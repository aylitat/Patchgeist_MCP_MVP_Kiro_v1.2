import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { IdentityService } from '../src/identity/identity-service.js';
import { DomainError } from '../src/identity/errors.js';
import { startHttpHost, type RunningHttpHost } from '../src/mcp/http-host.js';
import { assertExecutionRight } from '../src/work/assignment.js';
import { callTool, connectHttpClient, createTestWorkspace, errorCodeOf, type TestWorkspace } from './helpers/workspace.js';

function insertIssue(db: DatabaseSync, id: string, projectId: string, ownerId: string, status = 'in_progress'): void {
  db.prepare(
    `INSERT INTO issues (id, project_id, title, goal, acceptance, status, owner_actor_id, created_by_actor_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-11-16T00:00:00.000Z', '2026-11-16T00:00:00.000Z')`,
  ).run(id, projectId, `Issue ${id}`, `Goal for ${id}`, `Acceptance for ${id}`, status, ownerId, ownerId);
}

function issueRow(db: DatabaseSync, id: string): { owner_actor_id: string; assignment_version: number; version: number } {
  return db.prepare('SELECT owner_actor_id, assignment_version, version FROM issues WHERE id = ?').get(id) as {
    owner_actor_id: string;
    assignment_version: number;
    version: number;
  };
}

function count(db: DatabaseSync, sql: string, ...params: string[]): number {
  return (db.prepare(sql).get(...params) as { n: number }).n;
}

describe('T03 takeover: predecessor hands issues to a new Actor', () => {
  let ws: TestWorkspace;
  let host: RunningHttpHost;
  let backendRole: string;
  let frontendRole: string;
  let predecessorId: string;
  let predecessorCapability: string;
  const clients: Awaited<ReturnType<typeof connectHttpClient>>['client'][] = [];

  async function connect(name: string) {
    const { client } = await connectHttpClient(host.url, name);
    clients.push(client);
    return client;
  }

  before(async () => {
    ws = createTestWorkspace();
    host = await startHttpHost({ identity: new IdentityService(ws.db) });
    backendRole = ws.backendRoleId;
    frontendRole = ws.frontendRoleId;
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: backendRole });
    const predecessor = ws.admin.join({ inviteCode: invite.code, displayName: 'Predecessor B' });
    predecessorId = predecessor.actorId;
    predecessorCapability = predecessor.sessionCapability;
  });

  after(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await host.close();
    ws.close();
  });

  it('refuses to create a takeover invitation that names issues the predecessor does not own, finished issues, or no issues', () => {
    insertIssue(ws.db, 'owned-by-other', ws.projectId, predecessorId);
    const other = ws.admin.join({
      inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: backendRole }).code,
      displayName: 'Other',
    }).actorId;
    insertIssue(ws.db, 'owned-by-third', ws.projectId, other);
    insertIssue(ws.db, 'finished', ws.projectId, predecessorId, 'done');

    assert.throws(
      () => ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: backendRole, fromActorId: predecessorId, issueIds: ['owned-by-third'] }),
      (e: unknown) => e instanceof DomainError && e.code === 'invalid_owner',
    );
    assert.throws(
      () => ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: backendRole, fromActorId: predecessorId, issueIds: ['finished'] }),
      (e: unknown) => e instanceof DomainError && e.code === 'invalid_transition',
    );
    assert.throws(
      () => ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: backendRole, fromActorId: predecessorId, issueIds: [] }),
      (e: unknown) => e instanceof DomainError && e.code === 'invalid_input',
    );
    assert.throws(
      () => ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: backendRole, fromActorId: predecessorId, issueIds: ['missing-issue'] }),
      (e: unknown) => e instanceof DomainError && e.code === 'not_found',
    );
  });

  it('moves only the scoped issue to a new Actor, bumps versions, and writes handoff, event and inbox rows', async () => {
    insertIssue(ws.db, 'issue-201', ws.projectId, predecessorId);
    insertIssue(ws.db, 'issue-202', ws.projectId, predecessorId);
    const invite = ws.admin.createTakeoverInvitation({
      projectId: ws.projectId,
      roleId: backendRole,
      fromActorId: predecessorId,
      issueIds: ['issue-201'],
    });

    const successor = await connect('successor-C');
    const joined = await callTool(successor, 'workspace.join', {
      invite_code: invite.code,
      mode: 'takeover',
      display_name: 'Successor C',
    });
    assert.equal(joined.isError, false, joined.rawText);
    const successorId = joined.data['actor_id'] as string;
    assert.notEqual(successorId, predecessorId, 'takeover always creates a new Actor');

    const handoff = (joined.data['handoff'] as { issues: Array<Record<string, unknown>> }).issues;
    assert.equal(handoff.length, 1);
    assert.equal(handoff[0]?.['issue_id'], 'issue-201');
    assert.equal(handoff[0]?.['from_actor_id'], predecessorId);
    assert.equal(handoff[0]?.['assignment_version'], 2);
    assert.equal(handoff[0]?.['goal'], 'Goal for issue-201');
    assert.equal(handoff[0]?.['acceptance'], 'Acceptance for issue-201');

    const moved = issueRow(ws.db, 'issue-201');
    assert.equal(moved.owner_actor_id, successorId);
    assert.equal(moved.assignment_version, 2);
    assert.equal(moved.version, 2);

    const untouched = issueRow(ws.db, 'issue-202');
    assert.equal(untouched.owner_actor_id, predecessorId, 'issues outside the invitation scope stay with the predecessor');
    assert.equal(untouched.assignment_version, 1);

    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM handoffs WHERE issue_id = 'issue-201' AND from_actor_id = ? AND to_actor_id = ? AND old_assignment_version = 1 AND new_assignment_version = 2", predecessorId, successorId), 1);
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM inbox WHERE issue_id = 'issue-201' AND recipient_actor_id = ?", predecessorId), 1);
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM inbox WHERE issue_id = 'issue-201' AND recipient_actor_id = ?", successorId), 1);
    assert.equal(count(ws.db, "SELECT COUNT(*) AS n FROM events WHERE type = 'issue.reassigned' AND actor_id = ?", successorId), 1);
  });

  it('lets the successor act with the new version and refuses the predecessor, who still holds the old version', () => {
    assert.throws(
      () => assertExecutionRight(ws.db, 'issue-201', predecessorId, 1),
      (e: unknown) => e instanceof DomainError && e.code === 'scope_denied',
      'predecessor with the old version is refused',
    );
    assert.throws(
      () => assertExecutionRight(ws.db, 'issue-201', predecessorId, 2),
      (e: unknown) => e instanceof DomainError && e.code === 'scope_denied',
      'predecessor is refused even with the new version number',
    );
    const successorId = (ws.db.prepare("SELECT owner_actor_id AS o FROM issues WHERE id = 'issue-201'").get() as { o: string }).o;
    assert.throws(
      () => assertExecutionRight(ws.db, 'issue-201', successorId, 1),
      (e: unknown) => e instanceof DomainError && e.code === 'stale_assignment',
      'successor with a stale version is refused',
    );
    const right = assertExecutionRight(ws.db, 'issue-201', successorId, 2);
    assert.equal(right.assignmentVersion, 2);
  });

  it('keeps the predecessor capability valid for reading history, and its earlier actor record unchanged', () => {
    const resolved = new IdentityService(ws.db).resolveCapability(predecessorCapability);
    assert.equal(resolved.actorId, predecessorId, 'the old session still identifies the predecessor for read-only history');
    const actor = ws.db.prepare('SELECT display_name, role_id FROM actors WHERE id = ?').get(predecessorId) as { display_name: string; role_id: string };
    assert.equal(actor.display_name, 'Predecessor B');
    assert.equal(actor.role_id, backendRole);
  });

  it('refuses a takeover invitation used with mode new, and does not consume it', async () => {
    insertIssue(ws.db, 'issue-203', ws.projectId, predecessorId);
    const invite = ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: backendRole, fromActorId: predecessorId, issueIds: ['issue-203'] });
    const chat = await connect('wrong-mode');
    const wrong = await callTool(chat, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: 'Wrong' });
    assert.equal(errorCodeOf(wrong), 'scope_denied');
    assert.equal(issueRow(ws.db, 'issue-203').owner_actor_id, predecessorId);

    const right = await callTool(chat, 'workspace.join', { invite_code: invite.code, mode: 'takeover', display_name: 'Right' });
    assert.equal(right.isError, false, right.rawText);
  });

  it('accepts a takeover invitation only once', async () => {
    insertIssue(ws.db, 'issue-204', ws.projectId, predecessorId);
    const invite = ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: backendRole, fromActorId: predecessorId, issueIds: ['issue-204'] });
    const chat = await connect('once-only');
    const first = await callTool(chat, 'workspace.join', { invite_code: invite.code, mode: 'takeover', display_name: 'First' });
    assert.equal(first.isError, false);
    const second = await callTool(chat, 'workspace.join', { invite_code: invite.code, mode: 'takeover', display_name: 'Second' });
    assert.equal(errorCodeOf(second), 'invite_used');
  });

  it('rolls back the whole join when an issue changed owner after the invitation was issued', async () => {
    insertIssue(ws.db, 'issue-301', ws.projectId, predecessorId);
    const invite = ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: backendRole, fromActorId: predecessorId, issueIds: ['issue-301'] });

    const reassignedTo = ws.admin.join({
      inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: frontendRole }).code,
      displayName: 'Someone else',
    }).actorId;
    ws.db.prepare("UPDATE issues SET owner_actor_id = ? WHERE id = 'issue-301'").run(reassignedTo);

    const actorsBefore = count(ws.db, 'SELECT COUNT(*) AS n FROM actors');
    const handoffsBefore = count(ws.db, 'SELECT COUNT(*) AS n FROM handoffs');
    const chat = await connect('stale-invite');
    const outcome = await callTool(chat, 'workspace.join', { invite_code: invite.code, mode: 'takeover', display_name: 'Late' });
    assert.equal(errorCodeOf(outcome), 'stale_assignment');

    assert.equal(count(ws.db, 'SELECT COUNT(*) AS n FROM actors'), actorsBefore, 'no actor was created');
    assert.equal(count(ws.db, 'SELECT COUNT(*) AS n FROM handoffs'), handoffsBefore, 'no handoff was written');
    assert.equal(issueRow(ws.db, 'issue-301').owner_actor_id, reassignedTo, 'owner is unchanged');
    const unused = ws.db.prepare('SELECT used_at FROM invitations WHERE id = ?').get(invite.invitationId) as { used_at: string | null };
    assert.equal(unused.used_at, null, 'the invitation is still unused after the rollback');
  });

  it('lets exactly one of several concurrent chats take over an issue', async () => {
    insertIssue(ws.db, 'issue-401', ws.projectId, predecessorId);
    const invite = ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: backendRole, fromActorId: predecessorId, issueIds: ['issue-401'] });
    const racers = await Promise.all([1, 2, 3].map((n) => connect(`race-${n}`)));
    const outcomes = await Promise.all(
      racers.map((client, i) => callTool(client, 'workspace.join', { invite_code: invite.code, mode: 'takeover', display_name: `R${i}` })),
    );
    const winners = outcomes.filter((o) => !o.isError);
    assert.equal(winners.length, 1);
    assert.equal(issueRow(ws.db, 'issue-401').owner_actor_id, winners[0]?.data['actor_id']);
    assert.equal(issueRow(ws.db, 'issue-401').assignment_version, 2);
    for (const loser of outcomes.filter((o) => o.isError)) {
      assert.equal(errorCodeOf(loser), 'invite_used');
    }
  });
});
