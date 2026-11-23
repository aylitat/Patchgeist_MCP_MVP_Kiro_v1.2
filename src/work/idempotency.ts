import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withImmediateTransaction } from '../db/database.js';
import { DomainError } from '../identity/errors.js';

const IDEMPOTENCY_KEY_MAX = 128;

/**
 * Runs `fn` in one transaction. With a key, the first call stores its result,
 * and a retry with the same key and payload returns that result without repeating
 * any effect. A retry with a different payload is refused. Keys are scoped to
 * the calling Actor and tool, and the stored record commits with the effects.
 *
 * `fn` must not open its own transaction.
 */
export function runIdempotent<T>(
  db: DatabaseSync,
  actorId: string,
  tool: string,
  key: string | undefined,
  payload: unknown,
  fn: () => T,
): T {
  return withImmediateTransaction(db, () => {
    if (key === undefined) return fn();
    if (key.length === 0 || key.length > IDEMPOTENCY_KEY_MAX) {
      throw new DomainError('invalid_input', `idempotency key must be 1-${IDEMPOTENCY_KEY_MAX} characters.`);
    }
    const hash = createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
    const prior = db
      .prepare('SELECT payload_hash, result_json FROM idempotency_keys WHERE actor_id = ? AND tool = ? AND idem_key = ?')
      .get(actorId, tool, key) as { payload_hash: string; result_json: string } | undefined;
    if (prior) {
      if (prior.payload_hash !== hash) {
        throw new DomainError('idempotency_conflict', 'This idempotency key was used with a different request.');
      }
      return JSON.parse(prior.result_json) as T;
    }
    const result = fn();
    db.prepare(
      'INSERT INTO idempotency_keys (actor_id, tool, idem_key, payload_hash, result_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(actorId, tool, key, hash, JSON.stringify(result), new Date().toISOString());
    return result;
  });
}

/** Stable JSON for hashing: keys sorted at the top level, values as given. */
function canonicalJson(value: unknown): string {
  const record = value as Record<string, unknown>;
  const sorted = Object.keys(record)
    .sort()
    .map((key) => [key, record[key]]);
  return JSON.stringify(Object.fromEntries(sorted));
}
