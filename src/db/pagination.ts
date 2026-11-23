import { DomainError } from '../identity/errors.js';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/**
 * Keyset pagination on an integer, monotonically increasing id. Offset paging
 * would skip or repeat rows when new events arrive during a read.
 */
export function clampLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new DomainError('invalid_input', `limit must be an integer between 1 and ${MAX_PAGE_SIZE}.`);
  }
  return limit;
}

/** Cursor is the last id already seen. Zero means "from the beginning". */
export function parseCursor(cursor: string | undefined): number {
  if (cursor === undefined || cursor === '') return 0;
  if (!/^\d+$/.test(cursor)) {
    throw new DomainError('invalid_input', 'cursor must be a non-negative integer.');
  }
  const value = Number(cursor);
  if (!Number.isSafeInteger(value)) {
    throw new DomainError('invalid_input', 'cursor is out of range.');
  }
  return value;
}

export interface Page<T> {
  readonly items: readonly T[];
  /** Present only when more rows exist after this page. */
  readonly nextCursor: string | null;
}

/** Builds a page from `limit + 1` rows fetched by the caller. */
export function toPage<T extends { id: number }>(rowsPlusOne: readonly T[], limit: number): Page<T> {
  const hasMore = rowsPlusOne.length > limit;
  const items = hasMore ? rowsPlusOne.slice(0, limit) : rowsPlusOne;
  const last = items.at(-1);
  return { items, nextCursor: hasMore && last ? String(last.id) : null };
}
