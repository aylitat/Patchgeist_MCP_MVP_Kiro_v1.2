import type { DatabaseSync } from 'node:sqlite';
import { DomainError } from '../identity/errors.js';

export interface ExecutionRight {
  readonly issueId: string;
  readonly ownerActorId: string;
  readonly assignmentVersion: number;
  readonly version: number;
}

/**
 * Checks that `actorId` may act on an issue as its current owner, using the
 * assignment version the caller last saw. Every write that depends on ownership
 * must call this inside its transaction.
 *
 * - Unknown issue: `not_found`.
 * - Actor is not the current owner: `scope_denied`. This covers a predecessor
 *   after a takeover.
 * - Owner matches but the caller's assignment version is stale: `stale_assignment`.
 */
export function assertExecutionRight(
  db: DatabaseSync,
  issueId: string,
  actorId: string,
  expectedAssignmentVersion: number,
): ExecutionRight {
  const row = db
    .prepare('SELECT id, owner_actor_id, assignment_version, version FROM issues WHERE id = ?')
    .get(issueId) as
    | { id: string; owner_actor_id: string; assignment_version: number; version: number }
    | undefined;
  if (!row) throw new DomainError('not_found', `Issue ${issueId} not found.`);
  if (row.owner_actor_id !== actorId) {
    throw new DomainError('scope_denied', 'This Actor is not the current owner of the issue.');
  }
  if (row.assignment_version !== expectedAssignmentVersion) {
    throw new DomainError(
      'stale_assignment',
      `Assignment version is ${row.assignment_version}; caller presented ${expectedAssignmentVersion}.`,
    );
  }
  return {
    issueId: row.id,
    ownerActorId: row.owner_actor_id,
    assignmentVersion: row.assignment_version,
    version: row.version,
  };
}
