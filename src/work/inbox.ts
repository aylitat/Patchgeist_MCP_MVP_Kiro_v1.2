import type { DatabaseSync } from 'node:sqlite';
import { withImmediateTransaction } from '../db/database.js';
import { clampLimit, parseCursor, toPage, type Page } from '../db/pagination.js';
import { DomainError } from '../identity/errors.js';
import { ACTIVE_STATUSES } from './issue-service.js';
import { pendingResponseRows, type MessageRecord } from './message-service.js';

export const MAX_ACK_BATCH = 100;
const OWNED_ISSUE_LIMIT = 100;

export interface InboxItem {
  readonly id: number;
  readonly eventId: number;
  readonly kind: string;
  readonly issueId: string | null;
  readonly createdAt: string;
  readonly ackedAt: string | null;
}

export interface SyncResult {
  /** Active issues this Actor currently owns. Read-only; does not ACK anything. */
  readonly ownedIssues: readonly { id: string; title: string; status: string; assignmentVersion: number; version: number }[];
  /** Unacknowledged inbox items after the cursor. Reading them does not ACK them. */
  readonly inbox: Page<InboxItem>;
  /** Messages that asked this Actor to respond and have no reply from them yet. Reading does not answer them. */
  readonly pendingResponses: readonly MessageRecord[];
}

interface InboxRow {
  id: number;
  event_id: number;
  kind: string;
  issue_id: string | null;
  created_at: string;
  acked_at: string | null;
}

/**
 * Incremental sync for one Actor. The caller must already be verified.
 * Pass the returned `nextCursor` back to read the next page of unacknowledged items.
 */
export function syncActor(
  db: DatabaseSync,
  actorId: string,
  options: { cursor?: string | undefined; limit?: number | undefined } = {},
): SyncResult {
  const cursor = parseCursor(options.cursor);
  const limit = clampLimit(options.limit);

  const placeholders = ACTIVE_STATUSES.map(() => '?').join(', ');
  const owned = db
    .prepare(
      `SELECT id, title, status, assignment_version, version FROM issues
       WHERE owner_actor_id = ? AND status IN (${placeholders}) ORDER BY id LIMIT ?`,
    )
    .all(actorId, ...ACTIVE_STATUSES, OWNED_ISSUE_LIMIT) as {
    id: string;
    title: string;
    status: string;
    assignment_version: number;
    version: number;
  }[];

  const rows = db
    .prepare(
      `SELECT id, event_id, kind, issue_id, created_at, acked_at FROM inbox
       WHERE recipient_actor_id = ? AND acked_at IS NULL AND id > ?
       ORDER BY id LIMIT ?`,
    )
    .all(actorId, cursor, limit + 1) as unknown as InboxRow[];

  const items: InboxItem[] = rows.map((row) => ({
    id: row.id,
    eventId: row.event_id,
    kind: row.kind,
    issueId: row.issue_id,
    createdAt: row.created_at,
    ackedAt: row.acked_at,
  }));

  return {
    ownedIssues: owned.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      assignmentVersion: row.assignment_version,
      version: row.version,
    })),
    inbox: toPage(items, limit),
    pendingResponses: pendingResponseRows(db, actorId),
  };
}

/**
 * Acknowledges inbox items that belong to the caller. An ACK records that the
 * notice was seen. It does not accept, answer, or approve anything. The batch is
 * all-or-nothing: an id that belongs to another Actor, or does not exist, rolls
 * the whole batch back and returns `not_found`.
 */
export function ackInbox(db: DatabaseSync, actorId: string, inboxIds: readonly number[]): { acked: number } {
  if (inboxIds.length === 0 || inboxIds.length > MAX_ACK_BATCH) {
    throw new DomainError('invalid_input', `Acknowledge 1-${MAX_ACK_BATCH} items per call.`);
  }
  const ids = [...new Set(inboxIds)];
  return withImmediateTransaction(db, () => {
    const now = new Date().toISOString();
    let acked = 0;
    for (const id of ids) {
      if (!Number.isSafeInteger(id) || id < 1) throw new DomainError('invalid_input', 'Inbox ids must be positive integers.');
      const row = db.prepare('SELECT recipient_actor_id, acked_at FROM inbox WHERE id = ?').get(id) as
        | { recipient_actor_id: string; acked_at: string | null }
        | undefined;
      if (!row || row.recipient_actor_id !== actorId) {
        throw new DomainError('not_found', 'Inbox item not found.');
      }
      if (row.acked_at === null) {
        db.prepare('UPDATE inbox SET acked_at = ? WHERE id = ?').run(now, id);
        acked += 1;
      }
    }
    return { acked };
  });
}
