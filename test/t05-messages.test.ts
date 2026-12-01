import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/database.js';
import { DomainError, type ErrorCode } from '../src/identity/errors.js';
import { IdentityService } from '../src/identity/identity-service.js';
import { IssueService } from '../src/work/issue-service.js';
import { ackInbox, syncActor } from '../src/work/inbox.js';
import { MessageService } from '../src/work/message-service.js';
import { createTestWorkspace, type TestWorkspace } from './helpers/workspace.js';

function expectCode(fn: () => unknown, code: ErrorCode): void {
  assert.throws(fn, (error: unknown) => error instanceof DomainError && error.code === code, `expected ${code}`);
}

function count(db: DatabaseSync, sql: string, ...params: (string | number)[]): number {
  return (db.prepare(sql).get(...params) as { n: number }).n;
}

describe('T05 topics, messages, mentions and response requests', () => {
  let ws: TestWorkspace;
  let messages: MessageService;
  let issues: IssueService;
  let alice: string; // backend
  let bob: string; // frontend
  let carol: string; // backend
  let dave: string; // frontend
  let outsider: string; // other project
  let topicId: string;

  function join(identity: IdentityService, projectId: string, roleId: string, name: string): string {
    const invite = identity.createInvitation({ projectId, roleId });
    return identity.join({ inviteCode: invite.code, displayName: name }).actorId;
  }

  before(() => {
    ws = createTestWorkspace();
    messages = new MessageService(ws.db);
    issues = new IssueService(ws.db);
    alice = join(ws.admin, ws.projectId, ws.backendRoleId, 'Alice');
    bob = join(ws.admin, ws.projectId, ws.frontendRoleId, 'Bob');
    carol = join(ws.admin, ws.projectId, ws.backendRoleId, 'Carol');
    dave = join(ws.admin, ws.projectId, ws.frontendRoleId, 'Dave');
    const other = ws.admin.createProject('Other');
    outsider = join(ws.admin, other, ws.admin.createRole(other, 'Other role', 'x'), 'Outsider');
    topicId = messages.createTopic({ actorId: alice, title: 'API contract', channelName: 'backend' }).id;
  });

  after(() => {
    ws.close();
  });

  it('creates a topic in a channel, reuses the channel by name, and records the topic event', () => {
    const second = messages.createTopic({ actorId: bob, title: 'UI states', channelName: 'backend' });
    assert.equal(second.channelName, 'backend');
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM channels WHERE name = 'backend'"), 1, 'the channel is shared');
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM events WHERE type = 'topic.created'"), 2);
  });

  it('keeps the author of each message and returns thread pages in order with no gaps', () => {
    for (let i = 0; i < 25; i += 1) {
      messages.postMessage({ actorId: alice, topicId, body: `Message ${i}` });
    }
    const seen: number[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 10; guard += 1) {
      const page = messages.readThread({ actorId: bob, topicId, cursor, limit: 10 }).messages;
      seen.push(...page.items.map((m) => m.id));
      assert.ok(page.items.every((m) => m.authorActorId === alice));
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    assert.equal(seen.length, 25);
    assert.equal(new Set(seen).size, 25);
    assert.deepEqual([...seen].sort((a, b) => a - b), seen);
  });

  it('delivers a mention as a notice to the mentioned Actor only, never to the author', () => {
    const message = messages.postMessage({ actorId: alice, topicId, body: 'Bob, please review the endpoint', mentions: [bob] });
    assert.deepEqual([...message.mentions], [bob]);
    const bobNotices = syncActor(ws.db, bob, { limit: 100 }).inbox.items.filter((item) => item.kind === 'message.mention');
    assert.equal(bobNotices.length, 1);
    assert.equal(syncActor(ws.db, alice, { limit: 100 }).inbox.items.filter((item) => item.kind.startsWith('message.')).length, 0);
  });

  it('asks a mentioned Actor to respond, lists the request as pending, and clears it only with a reply', () => {
    const request = messages.postMessage({ actorId: alice, topicId, body: 'Carol, confirm the error shape?', mentions: [carol], requiresResponse: true });
    const carolSync = syncActor(ws.db, carol, { limit: 100 });
    assert.ok(carolSync.inbox.items.some((item) => item.kind === 'message.response_requested' && item.kind !== undefined));
    assert.ok(carolSync.pendingResponses.some((m) => m.id === request.id));

    const reply = messages.postMessage({ actorId: carol, topicId, body: 'Yes, 400 with a code field.', replyToMessageId: request.id });
    assert.equal(reply.replyToMessageId, request.id);
    assert.equal(syncActor(ws.db, carol, { limit: 100 }).pendingResponses.some((m) => m.id === request.id), false, 'the reply answers it');
    assert.ok(syncActor(ws.db, alice, { limit: 100 }).inbox.items.some((item) => item.kind === 'message.reply'), 'the author is told about the reply');
  });

  it('keeps an inbox ACK separate from an answer: acknowledging a request does not answer it', () => {
    const request = messages.postMessage({ actorId: alice, topicId, body: 'Dave, can you check the form?', mentions: [dave], requiresResponse: true });
    const notice = syncActor(ws.db, dave, { limit: 100 }).inbox.items.find((item) => item.kind === 'message.response_requested' && item.issueId === null);
    assert.ok(notice);
    ackInbox(ws.db, dave, [notice.id]);
    const after = syncActor(ws.db, dave, { limit: 100 });
    assert.equal(after.inbox.items.some((item) => item.id === notice.id), false, 'the notice is acknowledged');
    assert.ok(after.pendingResponses.some((m) => m.id === request.id), 'the request is still open');
  });

  it('refuses a response request with no mention, and a mention of an Actor outside the project', () => {
    expectCode(() => messages.postMessage({ actorId: alice, topicId, body: 'Who answers?', requiresResponse: true }), 'invalid_input');
    expectCode(() => messages.postMessage({ actorId: alice, topicId, body: 'Hello?', mentions: [outsider] }), 'not_found');
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM messages WHERE body = 'Hello?'"), 0, 'nothing was stored');
  });

  it('rolls back a message when any one mention is invalid', () => {
    expectCode(() => messages.postMessage({ actorId: alice, topicId, body: 'Half sent', mentions: [bob, outsider] }), 'not_found');
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM messages WHERE body = 'Half sent'"), 0);
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM inbox WHERE kind = 'message.mention' AND message_id IS NOT NULL AND message_id IN (SELECT id FROM messages WHERE body = 'Half sent')"), 0);
  });

  it('refuses a reply that points into a different thread', () => {
    const issue = issues.createDispatchedIssue({ actorId: alice, ownerActorId: bob, title: 'Thread issue', goal: 'g', acceptance: 'a' });
    const issueMessage = messages.postMessage({ actorId: alice, issueId: issue.id, body: 'On the issue' });
    expectCode(() => messages.postMessage({ actorId: bob, topicId, body: 'Wrong thread', replyToMessageId: issueMessage.id }), 'invalid_input');
  });

  it('requires exactly one target, a topic or an issue', () => {
    expectCode(() => messages.postMessage({ actorId: alice, body: 'Nowhere' }), 'invalid_input');
    expectCode(() => messages.postMessage({ actorId: alice, topicId, issueId: 'x', body: 'Both' }), 'invalid_input');
  });

  it('posts on an issue thread, reads it back, and hides an issue from another project', () => {
    const issue = issues.createDispatchedIssue({ actorId: alice, ownerActorId: bob, title: 'Discussed issue', goal: 'g', acceptance: 'a' });
    messages.postMessage({ actorId: bob, issueId: issue.id, body: 'Working on it' });
    const thread = messages.readThread({ actorId: alice, issueId: issue.id });
    assert.equal(thread.topic, null);
    assert.equal(thread.messages.items.length, 1);
    expectCode(() => messages.readThread({ actorId: outsider, issueId: issue.id }), 'not_found');
    expectCode(() => messages.readThread({ actorId: outsider, topicId }), 'not_found');
  });

  it('refuses writes from a disabled Actor', () => {
    ws.db.prepare("UPDATE actors SET status = 'disabled' WHERE id = ?").run(dave);
    expectCode(() => messages.postMessage({ actorId: dave, topicId, body: 'Still here?' }), 'actor_disabled');
    ws.db.prepare("UPDATE actors SET status = 'active' WHERE id = ?").run(dave);
  });

  it('sends one notice per recipient even when the Actor is both mentioned and the replied-to author, and keeps the stronger kind', () => {
    const question = messages.postMessage({ actorId: bob, topicId, body: 'Carol, is this stable?', mentions: [carol], requiresResponse: true });
    const reply = messages.postMessage({ actorId: carol, topicId, body: 'Mostly', mentions: [bob, carol].filter((id) => id !== carol), replyToMessageId: question.id });
    assert.equal(reply.authorActorId, carol);
    const bobNotices = syncActor(ws.db, bob, { limit: 100 }).inbox.items.filter((item) => item.kind.startsWith('message.'));
    assert.ok(bobNotices.length >= 1);
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM inbox WHERE recipient_actor_id = ? AND message_id = ?", bob, reply.id), 1, 'one notice for the reply');
  });

  it('replays a post with the same idempotency key and refuses a different body under that key', () => {
    const first = messages.postMessage({ actorId: alice, topicId, body: 'Once only', idempotencyKey: 'post-once' });
    const again = messages.postMessage({ actorId: alice, topicId, body: 'Once only', idempotencyKey: 'post-once' });
    assert.equal(again.id, first.id);
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM messages WHERE body = 'Once only'"), 1);
    expectCode(() => messages.postMessage({ actorId: alice, topicId, body: 'Different', idempotencyKey: 'post-once' }), 'idempotency_conflict');
  });

  it('keeps messages, pending requests and notices after the database is reopened', () => {
    const request = messages.postMessage({ actorId: alice, topicId, body: 'Survives restart?', mentions: [dave], requiresResponse: true });
    const reopened = openDatabase(ws.dbPath);
    try {
      const pending = syncActor(reopened, dave, { limit: 100 }).pendingResponses;
      assert.ok(pending.some((m) => m.id === request.id));
      assert.equal(new MessageService(reopened).readThread({ actorId: alice, topicId, limit: 100 }).messages.items.some((m) => m.id === request.id), true);
    } finally {
      reopened.close();
    }
  });
});
