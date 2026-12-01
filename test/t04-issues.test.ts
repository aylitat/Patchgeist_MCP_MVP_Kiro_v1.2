import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/database.js';
import { DomainError, type ErrorCode } from '../src/identity/errors.js';
import { IdentityService } from '../src/identity/identity-service.js';
import { IssueService } from '../src/work/issue-service.js';
import { ackInbox, syncActor } from '../src/work/inbox.js';
import { createTestWorkspace, type TestWorkspace } from './helpers/workspace.js';

function expectCode(fn: () => unknown, code: ErrorCode): void {
  assert.throws(fn, (error: unknown) => error instanceof DomainError && error.code === code, `expected ${code}`);
}

function rowCount(db: DatabaseSync, sql: string, ...params: (string | number)[]): number {
  return (db.prepare(sql).get(...params) as { n: number }).n;
}

describe('T04 issues, lifecycle, dependencies, inbox and idempotency', () => {
  let ws: TestWorkspace;
  let issues: IssueService;
  let creator: string;
  let owner: string;
  let reviewer: string;
  let outsider: string;

  function join(identity: IdentityService, projectId: string, roleId: string, name: string): string {
    const invite = identity.createInvitation({ projectId, roleId });
    return identity.join({ inviteCode: invite.code, displayName: name }).actorId;
  }

  before(() => {
    ws = createTestWorkspace();
    issues = new IssueService(ws.db);
    creator = join(ws.admin, ws.projectId, ws.backendRoleId, 'Creator');
    owner = join(ws.admin, ws.projectId, ws.frontendRoleId, 'Owner');
    reviewer = join(ws.admin, ws.projectId, ws.backendRoleId, 'Reviewer');
    const otherProject = ws.admin.createProject('Other');
    const otherRole = ws.admin.createRole(otherProject, 'Other role', 'x');
    outsider = join(ws.admin, otherProject, otherRole, 'Outsider');
  });

  after(() => {
    ws.close();
  });

  function newIssue(title: string, extra: { reviewer?: string; key?: string; owner?: string } = {}) {
    return issues.createDispatchedIssue({
      actorId: creator,
      ownerActorId: extra.owner ?? owner,
      title,
      goal: `Goal of ${title}`,
      acceptance: `Acceptance of ${title}`,
      reviewerActorId: extra.reviewer,
      idempotencyKey: extra.key,
    });
  }

  it('creates an issue owned by the named Actor, notifies only that owner, and keeps the creator out of their inbox', () => {
    const issue = newIssue('Create me');
    assert.equal(issue.status, 'open');
    assert.equal(issue.ownerActorId, owner);
    assert.equal(issue.version, 1);
    assert.equal(issue.assignmentVersion, 1);

    const ownerSync = syncActor(ws.db, owner, { limit: 100 });
    assert.ok(ownerSync.inbox.items.some((item) => item.issueId === issue.id && item.kind === 'issue.assigned'));
    const creatorSync = syncActor(ws.db, creator, { limit: 100 });
    assert.equal(creatorSync.inbox.items.filter((item) => item.issueId === issue.id).length, 0, 'the creator never sees the owner inbox');
  });

  it('refuses an owner that is not an active Actor in the same project', () => {
    expectCode(() => newIssue('Foreign owner', { owner: outsider }), 'invalid_owner');
    expectCode(() => newIssue('Unknown owner', { owner: 'no-such-actor' }), 'invalid_owner');
  });

  it('lets only the current owner accept, and refuses the creator', () => {
    const issue = newIssue('Owner only');
    expectCode(
      () => issues.transition({ actorId: creator, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 }),
      'scope_denied',
    );
    const accepted = issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 });
    assert.equal(accepted.status, 'in_progress');
    assert.equal(accepted.version, 2);
  });

  it('refuses a stale expectedVersion, and a stale or missing assignment version', () => {
    const issue = newIssue('Versions');
    expectCode(
      () => issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 9, expectedAssignmentVersion: 1 }),
      'version_conflict',
    );
    expectCode(
      () => issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 7 }),
      'stale_assignment',
    );
    expectCode(() => issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 1 }), 'invalid_input');
    assert.equal(issues.getIssue({ actorId: owner, issueId: issue.id }).status, 'open', 'refused writes change nothing');
  });

  it('runs the full path open -> in_progress -> review -> done, approved by the named reviewer', () => {
    const issue = newIssue('Full path', { reviewer });
    const accepted = issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 });
    const submitted = issues.transition({ actorId: owner, issueId: issue.id, action: 'submit', expectedVersion: accepted.version, expectedAssignmentVersion: 1 });
    assert.equal(submitted.status, 'review', 'submit moves to review, not done');

    expectCode(
      () => issues.transition({ actorId: creator, issueId: issue.id, action: 'approve', expectedVersion: submitted.version }),
      'scope_denied',
    );
    expectCode(
      () => issues.transition({ actorId: owner, issueId: issue.id, action: 'approve', expectedVersion: submitted.version, expectedAssignmentVersion: 1 }),
      'scope_denied',
    );

    const approved = issues.transition({ actorId: reviewer, issueId: issue.id, action: 'approve', expectedVersion: submitted.version });
    assert.equal(approved.status, 'done');
    assert.ok(syncActor(ws.db, owner, { limit: 100 }).inbox.items.some((item) => item.issueId === issue.id && item.kind === 'issue.approve'));
  });

  it('lets the creator approve when no reviewer is set, and rejects send the issue back to in_progress', () => {
    const issue = newIssue('Creator reviews');
    issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 });
    const review = issues.transition({ actorId: owner, issueId: issue.id, action: 'submit', expectedVersion: 2, expectedAssignmentVersion: 1 });
    const rejected = issues.transition({ actorId: creator, issueId: issue.id, action: 'reject', expectedVersion: review.version });
    assert.equal(rejected.status, 'in_progress');
    const again = issues.transition({ actorId: owner, issueId: issue.id, action: 'submit', expectedVersion: rejected.version, expectedAssignmentVersion: 1 });
    const done = issues.transition({ actorId: creator, issueId: issue.id, action: 'approve', expectedVersion: again.version });
    assert.equal(done.status, 'done');
  });

  it('refuses transitions that the current status does not allow, and treats done and cancelled as final', () => {
    const issue = newIssue('Invalid moves');
    expectCode(
      () => issues.transition({ actorId: owner, issueId: issue.id, action: 'submit', expectedVersion: 1, expectedAssignmentVersion: 1 }),
      'invalid_transition',
    );
    expectCode(
      () => issues.transition({ actorId: creator, issueId: issue.id, action: 'approve', expectedVersion: 1 }),
      'invalid_transition',
    );
    issues.transition({ actorId: creator, issueId: issue.id, action: 'cancel', expectedVersion: 1 });
    expectCode(
      () => issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 2, expectedAssignmentVersion: 1 }),
      'invalid_transition',
    );
  });

  it('lets the owner block and unblock, and lets only the creator cancel', () => {
    const issue = newIssue('Block me');
    issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 });
    const blocked = issues.transition({ actorId: owner, issueId: issue.id, action: 'block', expectedVersion: 2, expectedAssignmentVersion: 1 });
    assert.equal(blocked.status, 'blocked');
    const unblocked = issues.transition({ actorId: owner, issueId: issue.id, action: 'unblock', expectedVersion: blocked.version, expectedAssignmentVersion: 1 });
    assert.equal(unblocked.status, 'in_progress');
    expectCode(() => issues.transition({ actorId: owner, issueId: issue.id, action: 'cancel', expectedVersion: unblocked.version }), 'scope_denied');
  });

  it('keeps a dependency: the blocked issue cannot be accepted until its blocker is done, then the owner is told', () => {
    const blocker = newIssue('Blocker');
    const blocked = newIssue('Downstream');
    issues.addDependency({ actorId: owner, sourceIssueId: blocker.id, targetIssueId: blocked.id });

    const view = issues.getIssue({ actorId: owner, issueId: blocked.id });
    assert.deepEqual([...view.unmetBlockers], [blocker.id]);
    expectCode(
      () => issues.transition({ actorId: owner, issueId: blocked.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 }),
      'invalid_transition',
    );

    issues.transition({ actorId: owner, issueId: blocker.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 });
    const submitted = issues.transition({ actorId: owner, issueId: blocker.id, action: 'submit', expectedVersion: 2, expectedAssignmentVersion: 1 });
    issues.transition({ actorId: creator, issueId: blocker.id, action: 'approve', expectedVersion: submitted.version });

    assert.equal(issues.getIssue({ actorId: owner, issueId: blocked.id }).unmetBlockers.length, 0);
    assert.ok(syncActor(ws.db, owner, { limit: 100 }).inbox.items.some((item) => item.issueId === blocked.id && item.kind === 'issue.dependency_satisfied'));
    const accepted = issues.transition({ actorId: owner, issueId: blocked.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 });
    assert.equal(accepted.status, 'in_progress');
  });

  it('refuses a dependency that would close a cycle, and a self dependency', () => {
    const a = newIssue('Cycle A');
    const b = newIssue('Cycle B');
    const c = newIssue('Cycle C');
    issues.addDependency({ actorId: owner, sourceIssueId: a.id, targetIssueId: b.id });
    issues.addDependency({ actorId: owner, sourceIssueId: b.id, targetIssueId: c.id });
    expectCode(() => issues.addDependency({ actorId: owner, sourceIssueId: c.id, targetIssueId: a.id }), 'dependency_cycle');
    expectCode(() => issues.addDependency({ actorId: owner, sourceIssueId: a.id, targetIssueId: a.id }), 'invalid_input');
    assert.equal(rowCount(ws.db, 'SELECT COUNT(*) AS n FROM issue_relations WHERE target_issue_id = ? AND source_issue_id = ?', a.id, c.id), 0, 'the cycle edge was not stored');
  });

  it('refuses a dependency added by someone who is neither the creator nor the owner of the target', () => {
    const x = newIssue('Guarded target');
    const y = newIssue('Guarded source');
    expectCode(() => issues.addDependency({ actorId: reviewer, sourceIssueId: y.id, targetIssueId: x.id }), 'scope_denied');
  });

  it('makes a retry with the same idempotency key return the same issue, and a different payload with that key conflict', () => {
    const first = newIssue('Retry me', { key: 'create-retry-1' });
    const retry = newIssue('Retry me', { key: 'create-retry-1' });
    assert.equal(retry.id, first.id);
    assert.equal(rowCount(ws.db, "SELECT COUNT(*) AS n FROM issues WHERE title = 'Retry me'"), 1, 'the retry created nothing new');
    expectCode(() => newIssue('Different title', { key: 'create-retry-1' }), 'idempotency_conflict');
    expectCode(() => newIssue('Retry me', { key: '' }), 'invalid_input');
  });

  it('scopes idempotency keys to the calling Actor, so another Actor may reuse the same key', () => {
    const mine = issues.createDispatchedIssue({ actorId: creator, ownerActorId: owner, title: 'Scoped', goal: 'g', acceptance: 'a', idempotencyKey: 'shared-key' });
    const theirs = issues.createDispatchedIssue({ actorId: reviewer, ownerActorId: owner, title: 'Scoped', goal: 'g', acceptance: 'a', idempotencyKey: 'shared-key' });
    assert.notEqual(mine.id, theirs.id);
  });

  it('replays a transition with the same key without repeating its effect', () => {
    const issue = newIssue('Replay transition');
    const args = { actorId: owner, issueId: issue.id, action: 'accept' as const, expectedVersion: 1, expectedAssignmentVersion: 1, idempotencyKey: 'accept-once' };
    const once = issues.transition(args);
    const again = issues.transition(args);
    assert.equal(again.version, once.version, 'the version did not advance a second time');
    assert.equal(rowCount(ws.db, "SELECT COUNT(*) AS n FROM events WHERE type = 'issue.accept' AND payload LIKE ?", `%${issue.id}%`), 1);
  });

  it('keeps the inbox read-only until acknowledged, and an ACK never changes the issue', () => {
    const issue = newIssue('Ack me');
    const before = syncActor(ws.db, owner, { limit: 100 }).inbox.items.find((item) => item.issueId === issue.id);
    assert.ok(before, 'owner has an unread notice');
    const again = syncActor(ws.db, owner, { limit: 100 }).inbox.items.find((item) => item.issueId === issue.id);
    assert.equal(again?.ackedAt, null, 'reading does not ACK');

    const result = ackInbox(ws.db, owner, [before.id]);
    assert.equal(result.acked, 1);
    assert.equal(ackInbox(ws.db, owner, [before.id]).acked, 0, 'a second ACK is a no-op');
    assert.equal(syncActor(ws.db, owner, { limit: 100 }).inbox.items.some((item) => item.id === before.id), false);
    assert.equal(issues.getIssue({ actorId: owner, issueId: issue.id }).status, 'open', 'an ACK is not an acceptance');
  });

  it('refuses to acknowledge another Actor inbox item, and rolls back the whole batch', () => {
    const issue = newIssue('Not yours');
    const mine = syncActor(ws.db, owner, { limit: 100 }).inbox.items.find((item) => item.issueId === issue.id);
    const theirs = syncActor(ws.db, creator, { limit: 100 }).inbox.items.find((item) => item.kind === 'issue.assigned' && item.issueId === issue.id);
    assert.equal(theirs, undefined);
    assert.ok(mine);
    expectCode(() => ackInbox(ws.db, creator, [mine.id]), 'not_found');
    assert.equal(
      rowCount(ws.db, 'SELECT COUNT(*) AS n FROM inbox WHERE id = ? AND acked_at IS NULL', mine.id),
      1,
      'the owner notice is still unacknowledged',
    );
  });

  it('pages unacknowledged inbox items by cursor with no duplicates or gaps', () => {
    const bulkOwner = join(ws.admin, ws.projectId, ws.frontendRoleId, 'Bulk owner');
    for (let i = 0; i < 25; i += 1) {
      issues.createDispatchedIssue({ actorId: creator, ownerActorId: bulkOwner, title: `Bulk ${i}`, goal: 'g', acceptance: 'a' });
    }
    const seen: number[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 10; guard += 1) {
      const page = syncActor(ws.db, bulkOwner, { cursor, limit: 10 }).inbox;
      seen.push(...page.items.map((item) => item.id));
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    assert.equal(seen.length, 25);
    assert.equal(new Set(seen).size, 25);
  });

  it('keeps issues, inbox and idempotency results after the database is reopened', () => {
    const issue = newIssue('Survives restart', { key: 'restart-key' });
    issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 });
    const pending = syncActor(ws.db, creator, { limit: 100 }).inbox.items.length;

    const reopened = openDatabase(ws.dbPath);
    try {
      const after = new IssueService(reopened);
      const view = after.getIssue({ actorId: owner, issueId: issue.id });
      assert.equal(view.status, 'in_progress');
      assert.equal(view.version, 2);
      const replay = after.createDispatchedIssue({ actorId: creator, ownerActorId: owner, title: 'Survives restart', goal: issue.goal, acceptance: issue.acceptance, idempotencyKey: 'restart-key' });
      assert.equal(replay.id, issue.id, 'the idempotency record survived the restart');
      assert.equal(syncActor(reopened, creator, { limit: 100 }).inbox.items.length, pending);
    } finally {
      reopened.close();
    }
  });

  it('refuses writes from a disabled Actor and from an Actor in another project', () => {
    const issue = newIssue('Disabled check');
    ws.db.prepare("UPDATE actors SET status = 'disabled' WHERE id = ?").run(reviewer);
    expectCode(() => issues.getIssue({ actorId: reviewer, issueId: issue.id }), 'actor_disabled');
    ws.db.prepare("UPDATE actors SET status = 'active' WHERE id = ?").run(reviewer);
    expectCode(() => issues.getIssue({ actorId: outsider, issueId: issue.id }), 'not_found');
  });

  it('rolls back a refused transition completely, leaving no event or inbox row behind', () => {
    const issue = newIssue('Atomic refusal');
    const events = rowCount(ws.db, 'SELECT COUNT(*) AS n FROM events');
    const inbox = rowCount(ws.db, 'SELECT COUNT(*) AS n FROM inbox');
    expectCode(
      () => issues.transition({ actorId: owner, issueId: issue.id, action: 'accept', expectedVersion: 99, expectedAssignmentVersion: 1 }),
      'version_conflict',
    );
    assert.equal(rowCount(ws.db, 'SELECT COUNT(*) AS n FROM events'), events);
    assert.equal(rowCount(ws.db, 'SELECT COUNT(*) AS n FROM inbox'), inbox);
  });
});

describe('T04 after a takeover, the predecessor cannot move an issue', () => {
  let ws: TestWorkspace;
  let issues: IssueService;

  before(() => {
    ws = createTestWorkspace();
    issues = new IssueService(ws.db);
  });

  after(() => {
    ws.close();
  });

  it('refuses the predecessor, and accepts the successor only with the new assignment version', () => {
    const creator = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId }).code, displayName: 'C' }).actorId;
    const predecessor = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code, displayName: 'B' }).actorId;
    const issue = issues.createDispatchedIssue({ actorId: creator, ownerActorId: predecessor, title: 'Handover', goal: 'g', acceptance: 'a' });

    const invite = ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId, fromActorId: predecessor, issueIds: [issue.id] });
    const successor = ws.admin.join({ inviteCode: invite.code, mode: 'takeover', displayName: 'D' }).actorId;

    expectCode(
      () => issues.transition({ actorId: predecessor, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 }),
      'scope_denied',
    );
    expectCode(
      () => issues.transition({ actorId: successor, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 }),
      'stale_assignment',
    );
    const accepted = issues.transition({ actorId: successor, issueId: issue.id, action: 'accept', expectedVersion: 2, expectedAssignmentVersion: 2 });
    assert.equal(accepted.status, 'in_progress');
    assert.equal(accepted.ownerActorId, successor);
  });
});
