import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, openDatabase, runMigrations, withImmediateTransaction } from '../src/db/database.js';
import { clampLimit, parseCursor, toPage } from '../src/db/pagination.js';
import { updateWithExpectedVersion } from '../src/db/versioning.js';
import { DomainError } from '../src/identity/errors.js';
import { IdentityService } from '../src/identity/identity-service.js';

interface Seeded {
  readonly projectId: string;
  readonly actorId: string;
  readonly otherActorId: string;
  readonly roleId: string;
}

/** Creates a project, a role and two actors through the real identity path. */
function seed(db: DatabaseSync): Seeded {
  const identity = new IdentityService(db);
  const projectId = identity.createProject('Schema project');
  const roleId = identity.createRole(projectId, 'Backend', 'Backend role');
  const first = identity.createInvitation({ projectId, roleId });
  const second = identity.createInvitation({ projectId, roleId });
  const actorId = identity.join({ inviteCode: first.code, displayName: 'One' }).actorId;
  const otherActorId = identity.join({ inviteCode: second.code, displayName: 'Two' }).actorId;
  return { projectId, roleId, actorId, otherActorId };
}

function insertIssue(db: DatabaseSync, s: Seeded, id: string, status = 'open', version = 1): void {
  db.prepare(
    `INSERT INTO issues (id, project_id, title, goal, acceptance, status, owner_actor_id, created_by_actor_id, version, created_at, updated_at)
     VALUES (?, ?, 'Title', 'Goal', 'Acceptance', ?, ?, ?, ?, '2026-11-16T00:00:00.000Z', '2026-11-16T00:00:00.000Z')`,
  ).run(id, s.projectId, status, s.actorId, s.actorId, version);
}

function expectThrow(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => error instanceof Error && pattern.test(error.message));
}

describe('T02 data model and migrations', () => {
  let dir: string;
  let db: DatabaseSync;
  let s: Seeded;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'patchgeist-t02-'));
    db = openDatabase(join(dir, 'schema.sqlite'));
    s = seed(db);
  });

  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('opens a file database in WAL mode with foreign keys enforced and the latest schema version', () => {
    assert.equal((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal');
    assert.equal((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys, 1);
    assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, MIGRATIONS.at(-1)?.version);
  });

  it('rejects an issue whose owner is not an actor in the database (foreign key)', () => {
    expectThrow(
      () =>
        db
          .prepare(
            `INSERT INTO issues (id, project_id, title, goal, acceptance, status, owner_actor_id, created_by_actor_id, created_at, updated_at)
             VALUES ('fk-1', ?, 't', 'g', 'a', 'open', 'no-such-actor', ?, 'x', 'x')`,
          )
          .run(s.projectId, s.actorId),
      /FOREIGN KEY/,
    );
  });

  it('rejects an unknown issue status and a non-positive version (CHECK)', () => {
    expectThrow(() => insertIssue(db, s, 'bad-status', 'archived'), /CHECK/);
    expectThrow(() => insertIssue(db, s, 'bad-version', 'open', 0), /CHECK/);
  });

  it('rejects a dependency from an issue to itself', () => {
    insertIssue(db, s, 'self-1');
    expectThrow(
      () =>
        db
          .prepare("INSERT INTO issue_relations (source_issue_id, target_issue_id, kind, created_at) VALUES ('self-1', 'self-1', 'blocks', 'x')")
          .run(),
      /CHECK/,
    );
  });

  it('rejects a message that targets neither or both a topic and an issue', () => {
    insertIssue(db, s, 'msg-issue');
    db.prepare("INSERT INTO topics (id, project_id, title, created_by_actor_id, created_at) VALUES ('topic-1', ?, 'T', ?, 'x')").run(s.projectId, s.actorId);
    expectThrow(
      () =>
        db
          .prepare("INSERT INTO messages (project_id, author_actor_id, body, created_at) VALUES (?, ?, 'hi', 'x')")
          .run(s.projectId, s.actorId),
      /CHECK/,
    );
    expectThrow(
      () =>
        db
          .prepare("INSERT INTO messages (project_id, author_actor_id, topic_id, issue_id, body, created_at) VALUES (?, ?, 'topic-1', 'msg-issue', 'hi', 'x')")
          .run(s.projectId, s.actorId),
      /CHECK/,
    );
    db.prepare("INSERT INTO messages (project_id, author_actor_id, topic_id, body, created_at) VALUES (?, ?, 'topic-1', 'hi', 'x')").run(s.projectId, s.actorId);
  });

  it('rejects a takeover invitation without an issue scope or predecessor', () => {
    expectThrow(
      () =>
        db
          .prepare("INSERT INTO invitations (id, project_id, role_id, mode, code_hash, created_at, expires_at) VALUES ('tk-1', ?, ?, 'takeover', 'h1', 'x', 'y')")
          .run(s.projectId, s.roleId),
      /CHECK/,
    );
  });

  it('rejects a handoff that does not advance assignment_version by exactly one', () => {
    insertIssue(db, s, 'handoff-issue');
    expectThrow(
      () =>
        db
          .prepare(
            `INSERT INTO handoffs (project_id, issue_id, from_actor_id, to_actor_id, old_assignment_version, new_assignment_version, reason, created_at)
             VALUES (?, 'handoff-issue', ?, ?, 1, 3, 'skip', 'x')`,
          )
          .run(s.projectId, s.actorId, s.otherActorId),
      /CHECK/,
    );
  });

  it('allows one inbox row per recipient and event, and rejects a duplicate', () => {
    db.prepare("INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, ?, 'issue.created', '{}', 'x')").run(s.projectId, s.actorId);
    const eventId = (db.prepare('SELECT MAX(id) AS id FROM events').get() as { id: number }).id;
    db.prepare("INSERT INTO inbox (project_id, recipient_actor_id, event_id, kind, created_at) VALUES (?, ?, ?, 'issue', 'x')").run(s.projectId, s.otherActorId, eventId);
    expectThrow(
      () =>
        db
          .prepare("INSERT INTO inbox (project_id, recipient_actor_id, event_id, kind, created_at) VALUES (?, ?, ?, 'issue', 'x')")
          .run(s.projectId, s.otherActorId, eventId),
      /UNIQUE/,
    );
  });

  it('enforces unique channel names within a project', () => {
    db.prepare("INSERT INTO channels (id, project_id, name, created_at) VALUES ('ch-1', ?, 'general', 'x')").run(s.projectId);
    expectThrow(
      () => db.prepare("INSERT INTO channels (id, project_id, name, created_at) VALUES ('ch-2', ?, 'general', 'x')").run(s.projectId),
      /UNIQUE/,
    );
  });

  it('applies a versioned update once and reports a conflict for a stale version', () => {
    insertIssue(db, s, 'cas-1', 'open', 1);
    assert.equal(updateWithExpectedVersion(db, { table: 'issues', id: 'cas-1', expectedVersion: 1, set: { status: 'in_progress' } }), 2);
    assert.equal((db.prepare("SELECT status, version FROM issues WHERE id = 'cas-1'").get() as { status: string; version: number }).version, 2);
    assert.throws(
      () => updateWithExpectedVersion(db, { table: 'issues', id: 'cas-1', expectedVersion: 1, set: { status: 'done' } }),
      (error: unknown) => error instanceof DomainError && error.code === 'version_conflict',
    );
    assert.equal((db.prepare("SELECT status FROM issues WHERE id = 'cas-1'").get() as { status: string }).status, 'in_progress');
  });

  it('refuses to update columns outside the allow-list, including identity columns', () => {
    insertIssue(db, s, 'cas-2');
    expectThrow(
      () => updateWithExpectedVersion(db, { table: 'issues', id: 'cas-2', expectedVersion: 1, set: { project_id: 'other' } }),
      /may not be updated/,
    );
    expectThrow(
      () => updateWithExpectedVersion(db, { table: 'events' as 'issues', id: 'cas-2', expectedVersion: 1, set: { type: 'x' } }),
      /not versioned/,
    );
  });

  it('rolls back a failed transaction so no partial rows remain', () => {
    const before = (db.prepare('SELECT COUNT(*) AS n FROM channels').get() as { n: number }).n;
    expectThrow(
      () =>
        withImmediateTransaction(db, () => {
          db.prepare("INSERT INTO channels (id, project_id, name, created_at) VALUES ('ch-tx', ?, 'tx-name', 'x')").run(s.projectId);
          throw new Error('simulated failure after the first write');
        }),
      /simulated failure/,
    );
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM channels').get() as { n: number }).n, before);
  });

  it('pages events by keyset so no event is skipped or repeated while new events arrive', () => {
    for (let i = 0; i < 25; i += 1) {
      db.prepare("INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, ?, 'page.test', '{}', 'x')").run(s.projectId, s.actorId);
    }
    const seen: number[] = [];
    let cursor = parseCursor(undefined);
    const limit = clampLimit(10);
    for (let guard = 0; guard < 20; guard += 1) {
      const rows = db
        .prepare("SELECT id FROM events WHERE project_id = ? AND type = 'page.test' AND id > ? ORDER BY id LIMIT ?")
        .all(s.projectId, cursor, limit + 1) as { id: number }[];
      if (guard === 0) {
        db.prepare("INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, ?, 'page.test', '{}', 'x')").run(s.projectId, s.actorId);
      }
      const page = toPage(rows, limit);
      seen.push(...page.items.map((row) => row.id));
      if (page.nextCursor === null) break;
      cursor = parseCursor(page.nextCursor);
    }
    assert.equal(seen.length, 26, 'all 25 rows plus the row inserted mid-read appear exactly once');
    assert.equal(new Set(seen).size, seen.length);
    assert.deepEqual([...seen].sort((a, b) => a - b), seen);
  });

  it('validates limit and cursor inputs', () => {
    assert.throws(() => clampLimit(0), DomainError);
    assert.throws(() => clampLimit(101), DomainError);
    assert.throws(() => parseCursor('12abc'), DomainError);
    assert.equal(clampLimit(undefined), 20);
    assert.equal(parseCursor(''), 0);
  });

  it('reopening an up-to-date database runs no migration again', () => {
    const path = join(dir, 'schema.sqlite');
    db.close();
    const reopened = openDatabase(path);
    assert.equal((reopened.prepare("SELECT COUNT(*) AS n FROM channels WHERE name = 'general'").get() as { n: number }).n, 1);
    reopened.close();
    db = openDatabase(path);
  });
});

describe('T02 upgrade from schema version 1', () => {
  it('keeps identity data, existing invitations and joins when migrating v1 to the current version', () => {
    const dir = mkdtempSync(join(tmpdir(), 'patchgeist-t02-upgrade-'));
    const path = join(dir, 'v1.sqlite');
    let v1: DatabaseSync | undefined;
    let upgraded: DatabaseSync | undefined;
    try {
      v1 = new DatabaseSync(path);
      v1.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      runMigrations(v1, MIGRATIONS.slice(0, 1));
      // Seed with version-1 columns only, written directly, because the version-1 schema has no issue_scope column.
      const ts = '2026-11-16T00:00:00.000Z';
      v1.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p1', 'Legacy', ?)").run(ts);
      v1.prepare("INSERT INTO roles (id, project_id, name, profile, created_at) VALUES ('r1', 'p1', 'Backend', 'profile', ?)").run(ts);
      v1.prepare("INSERT INTO actors (id, project_id, role_id, kind, display_name, status, created_at) VALUES ('a1', 'p1', 'r1', 'agent', 'Legacy actor', 'active', ?)").run(ts);
      v1.prepare("INSERT INTO app_sessions (id, actor_id, capability_hash, created_at, expires_at) VALUES ('s1', 'a1', 'hash-legacy', ?, '2099-01-01T00:00:00.000Z')").run(ts);
      v1.prepare("INSERT INTO invitations (id, project_id, role_id, mode, code_hash, created_at, expires_at, used_at, used_by_actor_id) VALUES ('i1', 'p1', 'r1', 'new', 'hash-invite', ?, '2099-01-01T00:00:00.000Z', ?, 'a1')").run(ts, ts);
      v1.close();
      v1 = undefined;

      upgraded = openDatabase(path);
      assert.equal((upgraded.prepare('SELECT COUNT(*) AS n FROM actors').get() as { n: number }).n, 1);
      assert.equal((upgraded.prepare("SELECT display_name FROM actors WHERE id = 'a1'").get() as { display_name: string }).display_name, 'Legacy actor');
      assert.equal((upgraded.prepare("SELECT used_by_actor_id FROM invitations WHERE id = 'i1'").get() as { used_by_actor_id: string }).used_by_actor_id, 'a1');
      assert.equal((upgraded.prepare("SELECT capability_hash FROM app_sessions WHERE id = 's1'").get() as { capability_hash: string }).capability_hash, 'hash-legacy');
      assert.equal((upgraded.prepare("SELECT permissions FROM roles WHERE id = 'r1'").get() as { permissions: string }).permissions, '[]');
      assert.equal((upgraded.prepare('SELECT user_version AS v FROM pragma_user_version').get() as { v: number }).v, MIGRATIONS.at(-1)?.version);
    } finally {
      v1?.close();
      upgraded?.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});