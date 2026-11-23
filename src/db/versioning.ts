import type { DatabaseSync } from 'node:sqlite';
import { DomainError } from '../identity/errors.js';

/**
 * Optimistic concurrency for rows that carry a `version` column. The update only
 * applies when the stored version equals `expectedVersion`, and it increments the
 * version in the same statement. Table and column names come from fixed allow-lists
 * because SQL identifiers cannot be bound as parameters.
 */
const VERSIONED_TABLES: Readonly<Record<string, readonly string[]>> = {
  issues: ['title', 'goal', 'acceptance', 'status', 'owner_actor_id', 'reviewer_actor_id', 'updated_at'],
};

export type ColumnValue = string | number | null;

export interface VersionedUpdate {
  readonly table: keyof typeof VERSIONED_TABLES;
  readonly id: string;
  readonly expectedVersion: number;
  readonly set: Readonly<Record<string, ColumnValue>>;
}

/** Returns the new version. Throws `version_conflict` when the row changed or does not exist. */
export function updateWithExpectedVersion(db: DatabaseSync, update: VersionedUpdate): number {
  const allowed = VERSIONED_TABLES[update.table];
  if (!allowed) throw new Error(`Table ${update.table} is not versioned.`);

  const columns = Object.keys(update.set);
  if (columns.length === 0) throw new Error('No columns to update.');
  for (const column of columns) {
    if (!allowed.includes(column)) throw new Error(`Column ${column} may not be updated on ${update.table}.`);
  }

  const assignments = columns.map((column) => `${column} = ?`).join(', ');
  const values = columns.map((column) => update.set[column] ?? null);
  const result = db
    .prepare(`UPDATE ${update.table} SET ${assignments}, version = version + 1 WHERE id = ? AND version = ?`)
    .run(...values, update.id, update.expectedVersion);

  if (Number(result.changes) !== 1) {
    throw new DomainError('version_conflict', `${update.table} ${update.id} is not at version ${update.expectedVersion}.`);
  }
  return update.expectedVersion + 1;
}
