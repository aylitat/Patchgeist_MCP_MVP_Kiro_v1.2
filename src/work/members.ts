import type { DatabaseSync } from 'node:sqlite';
import { DomainError } from '../identity/errors.js';

export interface MemberRecord {
  readonly actorId: string;
  readonly displayName: string;
  readonly role: string;
  readonly status: string;
  /** Last time any session of this Actor authenticated. This is not an online status. */
  readonly lastSeenAt: string | null;
}

/**
 * Lists the Actors in the caller's project. Available to any active member. The
 * `lastSeenAt` value is the latest authenticated call, and it does not show
 * whether an Actor is online.
 */
export function listMembers(db: DatabaseSync, callerActorId: string): MemberRecord[] {
  const caller = db.prepare('SELECT project_id, status FROM actors WHERE id = ?').get(callerActorId) as
    | { project_id: string; status: string }
    | undefined;
  if (!caller) throw new DomainError('unauthorized', 'Caller is not a known Actor.');
  if (caller.status !== 'active') throw new DomainError('actor_disabled', 'The Actor is disabled.');

  const rows = db
    .prepare(
      `SELECT a.id, a.display_name, a.status, r.name AS role_name,
              (SELECT MAX(s.last_seen_at) FROM app_sessions s WHERE s.actor_id = a.id) AS last_seen_at
       FROM actors a JOIN roles r ON r.id = a.role_id
       WHERE a.project_id = ? AND a.kind = 'agent'
       ORDER BY a.created_at, a.id`,
    )
    .all(caller.project_id) as { id: string; display_name: string; status: string; role_name: string; last_seen_at: string | null }[];
  return rows.map((row) => ({
    actorId: row.id,
    displayName: row.display_name,
    role: row.role_name,
    status: row.status,
    lastSeenAt: row.last_seen_at,
  }));
}
