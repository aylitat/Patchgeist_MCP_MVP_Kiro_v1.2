import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * A numbered, forward-only schema migration. Each migration runs once inside a
 * transaction; the applied version is stored in SQLite's `PRAGMA user_version`.
 */
export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'identity-core',
    sql: `
      CREATE TABLE projects (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        created_at  TEXT NOT NULL
      );

      CREATE TABLE roles (
        id          TEXT PRIMARY KEY,
        project_id  TEXT NOT NULL REFERENCES projects(id),
        name        TEXT NOT NULL,
        profile     TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        UNIQUE (project_id, name)
      );

      CREATE TABLE actors (
        id            TEXT PRIMARY KEY,
        project_id    TEXT NOT NULL REFERENCES projects(id),
        role_id       TEXT NOT NULL REFERENCES roles(id),
        kind          TEXT NOT NULL CHECK (kind IN ('agent', 'human')),
        display_name  TEXT NOT NULL,
        status        TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
        created_at    TEXT NOT NULL
      );

      CREATE TABLE app_sessions (
        id               TEXT PRIMARY KEY,
        actor_id         TEXT NOT NULL REFERENCES actors(id),
        client_label     TEXT,
        capability_hash  TEXT NOT NULL UNIQUE,
        created_at       TEXT NOT NULL,
        expires_at       TEXT NOT NULL,
        revoked_at       TEXT,
        last_seen_at     TEXT
      );

      CREATE TABLE invitations (
        id                  TEXT PRIMARY KEY,
        project_id          TEXT NOT NULL REFERENCES projects(id),
        role_id             TEXT NOT NULL REFERENCES roles(id),
        mode                TEXT NOT NULL CHECK (mode IN ('new')),
        code_hash           TEXT NOT NULL UNIQUE,
        created_at          TEXT NOT NULL,
        expires_at          TEXT NOT NULL,
        used_at             TEXT,
        used_by_actor_id    TEXT REFERENCES actors(id)
      );

      CREATE TABLE events (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id  TEXT NOT NULL REFERENCES projects(id),
        actor_id    TEXT REFERENCES actors(id),
        type        TEXT NOT NULL,
        payload     TEXT NOT NULL DEFAULT '{}',
        created_at  TEXT NOT NULL
      );
    `,
  },
];

/**
 * Opens a SQLite database with the pragmas required for a multi-process MCP
 * setup: WAL journal so several server processes can read while one writes,
 * foreign keys enforced, and a busy timeout so concurrent writers wait instead
 * of failing immediately.
 */
export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  runMigrations(db, MIGRATIONS);
  return db;
}

export function runMigrations(db: DatabaseSync, migrations: readonly Migration[]): void {
  const current = readUserVersion(db);
  const latest = migrations.at(-1)?.version ?? 0;
  if (current > latest) {
    throw new Error(`Database schema version ${current} is newer than this build (${latest}).`);
  }
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(migration.sql);
      db.exec(`PRAGMA user_version = ${migration.version};`);
      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    }
  }
}

function readUserVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version;').get() as { user_version: number } | undefined;
  return row?.user_version ?? 0;
}

/** Runs `fn` inside BEGIN IMMEDIATE, so the write lock is taken before any read. */
export function withImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}
