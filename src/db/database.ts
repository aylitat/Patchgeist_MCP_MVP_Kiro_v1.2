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
  {
    version: 2,
    name: 'work-model',
    sql: `
      ALTER TABLE roles ADD COLUMN permissions TEXT NOT NULL DEFAULT '[]';

      -- Rebuild invitations to admit 'takeover' and carry the issue scope and predecessor.
      CREATE TABLE invitations_v2 (
        id                  TEXT PRIMARY KEY,
        project_id          TEXT NOT NULL REFERENCES projects(id),
        role_id             TEXT NOT NULL REFERENCES roles(id),
        mode                TEXT NOT NULL CHECK (mode IN ('new', 'takeover')),
        code_hash           TEXT NOT NULL UNIQUE,
        issue_scope         TEXT,
        from_actor_id       TEXT REFERENCES actors(id),
        created_by_actor_id TEXT REFERENCES actors(id),
        created_at          TEXT NOT NULL,
        expires_at          TEXT NOT NULL,
        used_at             TEXT,
        used_by_actor_id    TEXT REFERENCES actors(id),
        CHECK (mode <> 'takeover' OR (issue_scope IS NOT NULL AND from_actor_id IS NOT NULL))
      );
      INSERT INTO invitations_v2 (id, project_id, role_id, mode, code_hash, created_at, expires_at, used_at, used_by_actor_id)
        SELECT id, project_id, role_id, mode, code_hash, created_at, expires_at, used_at, used_by_actor_id FROM invitations;
      DROP TABLE invitations;
      ALTER TABLE invitations_v2 RENAME TO invitations;

      CREATE TABLE channels (
        id          TEXT PRIMARY KEY,
        project_id  TEXT NOT NULL REFERENCES projects(id),
        name        TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        UNIQUE (project_id, name)
      );

      CREATE TABLE topics (
        id                   TEXT PRIMARY KEY,
        project_id           TEXT NOT NULL REFERENCES projects(id),
        channel_id           TEXT REFERENCES channels(id),
        title                TEXT NOT NULL,
        created_by_actor_id  TEXT NOT NULL REFERENCES actors(id),
        created_at           TEXT NOT NULL
      );

      CREATE TABLE issues (
        id                   TEXT PRIMARY KEY,
        project_id           TEXT NOT NULL REFERENCES projects(id),
        title                TEXT NOT NULL,
        goal                 TEXT NOT NULL,
        acceptance           TEXT NOT NULL,
        status               TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'blocked', 'review', 'done', 'cancelled')),
        owner_actor_id       TEXT NOT NULL REFERENCES actors(id),
        reviewer_actor_id    TEXT REFERENCES actors(id),
        created_by_actor_id  TEXT NOT NULL REFERENCES actors(id),
        source_topic_id      TEXT REFERENCES topics(id),
        assignment_version   INTEGER NOT NULL DEFAULT 1 CHECK (assignment_version >= 1),
        version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at           TEXT NOT NULL,
        updated_at           TEXT NOT NULL
      );
      CREATE INDEX issues_project_status ON issues (project_id, status);
      CREATE INDEX issues_owner_status ON issues (owner_actor_id, status);

      CREATE TABLE issue_relations (
        source_issue_id  TEXT NOT NULL REFERENCES issues(id),
        target_issue_id  TEXT NOT NULL REFERENCES issues(id),
        kind             TEXT NOT NULL CHECK (kind IN ('blocks')),
        created_at       TEXT NOT NULL,
        PRIMARY KEY (source_issue_id, target_issue_id, kind),
        CHECK (source_issue_id <> target_issue_id)
      );

      CREATE TABLE messages (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id          TEXT NOT NULL REFERENCES projects(id),
        author_actor_id     TEXT NOT NULL REFERENCES actors(id),
        topic_id            TEXT REFERENCES topics(id),
        issue_id            TEXT REFERENCES issues(id),
        body                TEXT NOT NULL,
        mentions            TEXT NOT NULL DEFAULT '[]',
        requires_response   INTEGER NOT NULL DEFAULT 0 CHECK (requires_response IN (0, 1)),
        reply_to_message_id INTEGER REFERENCES messages(id),
        created_at          TEXT NOT NULL,
        CHECK ((topic_id IS NULL) <> (issue_id IS NULL))
      );
      CREATE INDEX messages_topic ON messages (topic_id, id);
      CREATE INDEX messages_issue ON messages (issue_id, id);

      CREATE TABLE handoffs (
        id                      INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id              TEXT NOT NULL REFERENCES projects(id),
        issue_id                TEXT NOT NULL REFERENCES issues(id),
        from_actor_id           TEXT NOT NULL REFERENCES actors(id),
        to_actor_id             TEXT NOT NULL REFERENCES actors(id),
        invitation_id           TEXT REFERENCES invitations(id),
        old_assignment_version  INTEGER NOT NULL,
        new_assignment_version  INTEGER NOT NULL,
        reason                  TEXT NOT NULL,
        created_at              TEXT NOT NULL,
        CHECK (new_assignment_version = old_assignment_version + 1),
        CHECK (from_actor_id <> to_actor_id)
      );

      CREATE TABLE inbox (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id          TEXT NOT NULL REFERENCES projects(id),
        recipient_actor_id  TEXT NOT NULL REFERENCES actors(id),
        event_id            INTEGER NOT NULL REFERENCES events(id),
        kind                TEXT NOT NULL,
        issue_id            TEXT REFERENCES issues(id),
        message_id          INTEGER REFERENCES messages(id),
        created_at          TEXT NOT NULL,
        acked_at            TEXT,
        UNIQUE (recipient_actor_id, event_id)
      );
      CREATE INDEX inbox_recipient ON inbox (recipient_actor_id, acked_at, id);

      CREATE TABLE idempotency_keys (
        actor_id      TEXT NOT NULL REFERENCES actors(id),
        tool          TEXT NOT NULL,
        idem_key      TEXT NOT NULL,
        payload_hash  TEXT NOT NULL,
        result_json   TEXT NOT NULL,
        created_at    TEXT NOT NULL,
        PRIMARY KEY (actor_id, tool, idem_key)
      );

      CREATE INDEX events_project_id ON events (project_id, id);
    `,
  },
  {
    version: 3,
    name: 'proposals',
    sql: `
      -- Requests that a decision-maker must approve before the server acts. There is no expiry.
      -- Invitation codes are created when the requester claims an approved proposal, so no secret is stored here.
      CREATE TABLE proposals (
        id                    TEXT PRIMARY KEY,
        project_id            TEXT NOT NULL REFERENCES projects(id),
        kind                  TEXT NOT NULL CHECK (kind IN ('invite.new', 'invite.takeover', 'task.dispatch')),
        requested_by_actor_id TEXT NOT NULL REFERENCES actors(id),
        payload               TEXT NOT NULL,
        status                TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'claimed')),
        decided_by_actor_id   TEXT REFERENCES actors(id),
        decision_reason       TEXT,
        result                TEXT,
        created_at            TEXT NOT NULL,
        decided_at            TEXT,
        claimed_at            TEXT,
        CHECK (decided_by_actor_id IS NULL OR decided_by_actor_id <> requested_by_actor_id)
      );
      CREATE INDEX proposals_project_status ON proposals (project_id, status, created_at);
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
  // Already inside a transaction: the outer caller owns commit and rollback, so run inline.
  if (db.isTransaction) return fn();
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
