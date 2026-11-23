import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { clampLimit, parseCursor, toPage, type Page } from '../db/pagination.js';
import { DomainError } from '../identity/errors.js';
import { runIdempotent } from './idempotency.js';

const MAX_MENTIONS = 20;
const MAX_BODY = 4000;

export interface TopicRecord {
  readonly id: string;
  readonly projectId: string;
  readonly channelName: string | null;
  readonly title: string;
  readonly createdByActorId: string;
  readonly createdAt: string;
}

export interface MessageRecord {
  readonly id: number;
  readonly projectId: string;
  readonly authorActorId: string;
  readonly topicId: string | null;
  readonly issueId: string | null;
  readonly body: string;
  readonly mentions: readonly string[];
  readonly requiresResponse: boolean;
  readonly replyToMessageId: number | null;
  readonly createdAt: string;
}

interface MessageRow {
  id: number;
  project_id: string;
  author_actor_id: string;
  topic_id: string | null;
  issue_id: string | null;
  body: string;
  mentions: string;
  requires_response: number;
  reply_to_message_id: number | null;
  created_at: string;
}

interface Member {
  id: string;
  project_id: string;
  status: string;
}

/** Notice kinds, in priority order when one Actor qualifies for several. */
const KIND_PRIORITY = ['message.response_requested', 'message.reply', 'message.mention'] as const;

/**
 * Topics (open discussion) and threads on issues. Every operation takes an
 * already-verified `actorId`. Membership is checked on every call. Reading a
 * thread is open to active members of the project. Posting is also open to them
 * in this MVP, so the audit trail shows who said what.
 */
export class MessageService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  createTopic(input: {
    actorId: string;
    title: string;
    channelName?: string | undefined;
    idempotencyKey?: string | undefined;
  }): TopicRecord {
    return runIdempotent(this.db, input.actorId, 'topic.create', input.idempotencyKey, { title: input.title, channel: input.channelName ?? null }, () => {
      const author = this.activeMember(input.actorId);
      const title = requireText(input.title, 'title', 200);
      const channelId = input.channelName === undefined ? null : this.ensureChannel(author.project_id, requireText(input.channelName, 'channel', 60));
      const id = randomUUID();
      const now = new Date().toISOString();
      this.db
        .prepare('INSERT INTO topics (id, project_id, channel_id, title, created_by_actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, author.project_id, channelId, title, input.actorId, now);
      this.db
        .prepare('INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(author.project_id, input.actorId, 'topic.created', JSON.stringify({ topic_id: id }), now);
      return this.loadTopic(id);
    });
  }

  /**
   * Posts a message to a topic or to an issue thread (exactly one). Mentioned
   * Actors and the author of a replied-to message receive an inbox notice. A
   * `requiresResponse` message needs at least one mention, and every mentioned
   * Actor is asked to answer it.
   */
  postMessage(input: {
    actorId: string;
    topicId?: string | undefined;
    issueId?: string | undefined;
    body: string;
    mentions?: readonly string[] | undefined;
    requiresResponse?: boolean | undefined;
    replyToMessageId?: number | undefined;
    idempotencyKey?: string | undefined;
  }): MessageRecord {
    const payload = {
      topic: input.topicId ?? null,
      issue: input.issueId ?? null,
      body: input.body,
      mentions: [...(input.mentions ?? [])].sort(),
      requires: input.requiresResponse ?? false,
      reply_to: input.replyToMessageId ?? null,
    };
    return runIdempotent(this.db, input.actorId, 'message.post', input.idempotencyKey, payload, () => this.postCore(input));
  }

  /** Reads a thread page by page, oldest first, from a cursor. */
  readThread(input: { actorId: string; topicId?: string | undefined; issueId?: string | undefined; cursor?: string | undefined; limit?: number | undefined }): {
    topic: TopicRecord | null;
    messages: Page<MessageRecord>;
  } {
    const member = this.activeMember(input.actorId);
    const target = this.resolveTarget(member.project_id, input.topicId, input.issueId);
    const cursor = parseCursor(input.cursor);
    const limit = clampLimit(input.limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM messages WHERE project_id = ? AND ${target.column} = ? AND id > ? ORDER BY id LIMIT ?`,
      )
      .all(member.project_id, target.value, cursor, limit + 1) as unknown as MessageRow[];
    return {
      topic: target.column === 'topic_id' ? this.loadTopic(target.value) : null,
      messages: toPage(rows.map(toMessage), limit),
    };
  }

  // ----- core, called inside a transaction -----

  private postCore(input: {
    actorId: string;
    topicId?: string | undefined;
    issueId?: string | undefined;
    body: string;
    mentions?: readonly string[] | undefined;
    requiresResponse?: boolean | undefined;
    replyToMessageId?: number | undefined;
  }): MessageRecord {
    const author = this.activeMember(input.actorId);
    const target = this.resolveTarget(author.project_id, input.topicId, input.issueId);
    const body = requireText(input.body, 'body', MAX_BODY);

    const mentions = [...new Set(input.mentions ?? [])];
    if (mentions.length > MAX_MENTIONS) throw new DomainError('invalid_input', `At most ${MAX_MENTIONS} mentions per message.`);
    for (const mentioned of mentions) {
      const member = this.loadMember(mentioned);
      if (!member || member.project_id !== author.project_id || member.status !== 'active') {
        throw new DomainError('not_found', 'A mentioned Actor is not an active member of this project.');
      }
    }
    const requiresResponse = input.requiresResponse ?? false;
    if (requiresResponse && mentions.length === 0) {
      throw new DomainError('invalid_input', 'A message that requires a response must mention at least one Actor.');
    }

    let replyTarget: MessageRow | undefined;
    if (input.replyToMessageId !== undefined) {
      replyTarget = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(input.replyToMessageId) as MessageRow | undefined;
      if (!replyTarget || replyTarget.project_id !== author.project_id || replyTarget[target.column] !== target.value) {
        throw new DomainError('invalid_input', 'reply_to must be a message in the same thread.');
      }
    }

    const now = new Date().toISOString();
    const inserted = this.db
      .prepare(
        `INSERT INTO messages (project_id, author_actor_id, topic_id, issue_id, body, mentions, requires_response, reply_to_message_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        author.project_id,
        input.actorId,
        input.topicId ?? null,
        input.issueId ?? null,
        body,
        JSON.stringify(mentions),
        requiresResponse ? 1 : 0,
        input.replyToMessageId ?? null,
        now,
      );
    const messageId = Number(inserted.lastInsertRowid);

    const recipients = new Map<string, (typeof KIND_PRIORITY)[number]>();
    const offer = (recipient: string, kind: (typeof KIND_PRIORITY)[number]) => {
      if (recipient === input.actorId) return;
      const current = recipients.get(recipient);
      if (current === undefined || KIND_PRIORITY.indexOf(kind) < KIND_PRIORITY.indexOf(current)) recipients.set(recipient, kind);
    };
    for (const mentioned of mentions) offer(mentioned, requiresResponse ? 'message.response_requested' : 'message.mention');
    if (replyTarget) offer(replyTarget.author_actor_id, 'message.reply');

    const event = this.db
      .prepare('INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(author.project_id, input.actorId, 'message.posted', JSON.stringify({ message_id: messageId, topic_id: input.topicId ?? null, issue_id: input.issueId ?? null }), now);
    const eventId = Number(event.lastInsertRowid);
    for (const [recipient, kind] of recipients) {
      this.db
        .prepare(
          `INSERT INTO inbox (project_id, recipient_actor_id, event_id, kind, issue_id, message_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(author.project_id, recipient, eventId, kind, input.issueId ?? null, messageId, now);
    }

    return toMessage(this.db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as unknown as MessageRow);
  }

  // ----- helpers -----

  private activeMember(actorId: string): Member {
    const member = this.loadMember(actorId);
    if (!member) throw new DomainError('unauthorized', 'Caller is not a known Actor.');
    if (member.status !== 'active') throw new DomainError('actor_disabled', 'The Actor is disabled.');
    return member;
  }

  private loadMember(actorId: string): Member | undefined {
    return this.db.prepare('SELECT id, project_id, status FROM actors WHERE id = ?').get(actorId) as Member | undefined;
  }

  /** Returns the column and value that identify the thread, after checking the target is in the caller's project. */
  private resolveTarget(projectId: string, topicId: string | undefined, issueId: string | undefined): { column: 'topic_id' | 'issue_id'; value: string } {
    if ((topicId === undefined) === (issueId === undefined)) {
      throw new DomainError('invalid_input', 'Name exactly one of topicId or issueId.');
    }
    if (topicId !== undefined) {
      const row = this.db.prepare('SELECT project_id FROM topics WHERE id = ?').get(topicId) as { project_id: string } | undefined;
      if (!row || row.project_id !== projectId) throw new DomainError('not_found', 'Topic not found.');
      return { column: 'topic_id', value: topicId };
    }
    const row = this.db.prepare('SELECT project_id FROM issues WHERE id = ?').get(issueId as string) as { project_id: string } | undefined;
    if (!row || row.project_id !== projectId) throw new DomainError('not_found', 'Issue not found.');
    return { column: 'issue_id', value: issueId as string };
  }

  private ensureChannel(projectId: string, name: string): string {
    const existing = this.db.prepare('SELECT id FROM channels WHERE project_id = ? AND name = ?').get(projectId, name) as { id: string } | undefined;
    if (existing) return existing.id;
    const id = randomUUID();
    this.db.prepare('INSERT INTO channels (id, project_id, name, created_at) VALUES (?, ?, ?, ?)').run(id, projectId, name, new Date().toISOString());
    return id;
  }

  private loadTopic(topicId: string): TopicRecord {
    const row = this.db
      .prepare(
        `SELECT t.id, t.project_id, c.name AS channel_name, t.title, t.created_by_actor_id, t.created_at
         FROM topics t LEFT JOIN channels c ON c.id = t.channel_id WHERE t.id = ?`,
      )
      .get(topicId) as { id: string; project_id: string; channel_name: string | null; title: string; created_by_actor_id: string; created_at: string } | undefined;
    if (!row) throw new DomainError('not_found', 'Topic not found.');
    return {
      id: row.id,
      projectId: row.project_id,
      channelName: row.channel_name,
      title: row.title,
      createdByActorId: row.created_by_actor_id,
      createdAt: row.created_at,
    };
  }
}

/**
 * Messages that ask this Actor to respond and that they have not yet answered.
 * An answer is a message by this Actor that replies to the request. Reading the
 * list does not change anything, and an inbox ACK does not count as an answer.
 */
export function pendingResponseRows(db: DatabaseSync, actorId: string): MessageRecord[] {
  const rows = db
    .prepare(
      `SELECT m.* FROM messages m
       WHERE m.requires_response = 1
         AND m.author_actor_id <> ?
         AND EXISTS (SELECT 1 FROM json_each(m.mentions) j WHERE j.value = ?)
         AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.reply_to_message_id = m.id AND r.author_actor_id = ?)
       ORDER BY m.id`,
    )
    .all(actorId, actorId, actorId) as unknown as MessageRow[];
  return rows.map(toMessage);
}

function toMessage(row: MessageRow): MessageRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    authorActorId: row.author_actor_id,
    topicId: row.topic_id,
    issueId: row.issue_id,
    body: row.body,
    mentions: JSON.parse(row.mentions) as string[],
    requiresResponse: row.requires_response === 1,
    replyToMessageId: row.reply_to_message_id,
    createdAt: row.created_at,
  };
}

function requireText(value: string, field: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw new DomainError('invalid_input', `${field} must be 1-${maxLength} characters.`);
  }
  return trimmed;
}
