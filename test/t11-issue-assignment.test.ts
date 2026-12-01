import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DomainError, type ErrorCode } from '../src/identity/errors.js';
import { createServices, type Services } from '../src/services.js';
import { createTestWorkspace, type TestWorkspace } from './helpers/workspace.js';

function expectCode(fn: () => unknown, code: ErrorCode): void {
  assert.throws(fn, (error: unknown) => error instanceof DomainError && error.code === code, `expected ${code}`);
}

describe('T11 issue assignment: an Actor may only own its own issues unless an approved dispatch creates them', () => {
  let ws: TestWorkspace;
  let s: Services;
  let lead: string; // propose; files dispatch proposals
  let worker: string; // agent that other Actors may assign work to
  let dana: string; // human approver

  before(() => {
    ws = createTestWorkspace();
    s = createServices(ws.db);
    const leadRole = ws.admin.createRole(ws.projectId, 'Lead', 'Files proposals.', ['propose']);
    const approverRole = ws.admin.createRole(ws.projectId, 'Approver', 'Approves.', ['approve']);
    lead = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: leadRole }).code, displayName: 'Lead' }).actorId;
    worker = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code, displayName: 'Worker' }).actorId;
    dana = ws.admin.createHumanActor({ projectId: ws.projectId, roleId: approverRole, displayName: 'Dana' });
  });

  after(() => {
    ws.close();
  });

  const dispatch = (ownerActorId: string, title = 'Dispatch') => ({
    ownerActorId,
    title,
    goal: 'Do the work.',
    acceptance: 'It is done.',
  });

  function issueCount(): number {
    return (ws.db.prepare('SELECT COUNT(*) AS n FROM issues').get() as { n: number }).n;
  }

  it('refuses issue creation that names another Actor as owner, and writes nothing', () => {
    const before = issueCount();
    const events = (ws.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n;
    expectCode(
      () => s.issues.createIssue({ actorId: lead, ownerActorId: worker, title: 'Direct', goal: 'g', acceptance: 'a' }),
      'scope_denied',
    );
    assert.equal(issueCount(), before, 'no issue row');
    assert.equal((ws.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n, events, 'no event row');
  });

  it('still lets an Actor create and own its own issue, and replays a retry with the same key', () => {
    const first = s.issues.createIssue({ actorId: worker, ownerActorId: worker, title: 'Mine', goal: 'g', acceptance: 'a', idempotencyKey: 'own-1' });
    assert.equal(first.ownerActorId, worker);
    assert.equal(first.createdByActorId, worker);
    const retry = s.issues.createIssue({ actorId: worker, ownerActorId: worker, title: 'Mine', goal: 'g', acceptance: 'a', idempotencyKey: 'own-1' });
    assert.equal(retry.id, first.id);
  });

  it('creates nothing while the dispatch is pending, and nothing when it is rejected', () => {
    const before = issueCount();
    const proposal = s.proposals.request({ actorId: lead, kind: 'task.dispatch', payload: dispatch(worker, 'Pending') });
    assert.equal(proposal.status, 'pending');
    assert.equal(issueCount(), before, 'a pending dispatch is not an issue');

    const rejected = s.proposals.request({ actorId: lead, kind: 'task.dispatch', payload: dispatch(worker, 'Rejected') });
    s.proposals.decide({ actorId: dana, proposalId: rejected.id, decision: 'reject', reason: 'Not now.' });
    assert.equal(issueCount(), before, 'a rejected dispatch creates no issue');
  });

  it('creates the issue with the requester as creator only when an approver approves it', () => {
    const proposal = s.proposals.request({ actorId: lead, kind: 'task.dispatch', payload: dispatch(worker, 'Approved') });
    const executed = s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'approve' });
    assert.equal(executed.status, 'executed');
    const issue = s.issues.getIssue({ actorId: worker, issueId: executed.result?.['issue_id'] as string });
    assert.equal(issue.ownerActorId, worker);
    assert.equal(issue.createdByActorId, lead);
    const notice = ws.db.prepare("SELECT kind FROM inbox WHERE recipient_actor_id = ? AND issue_id = ?").get(worker, issue.id) as { kind: string } | undefined;
    assert.equal(notice?.kind, 'issue.assigned', 'the owner is told about the assignment');
  });

  it('leaves the proposal pending when the owner is disabled before approval, so nothing is created', () => {
    const proposal = s.proposals.request({ actorId: lead, kind: 'task.dispatch', payload: dispatch(worker, 'Owner gone') });
    ws.db.prepare("UPDATE actors SET status = 'disabled' WHERE id = ?").run(worker);
    try {
      const before = issueCount();
      expectCode(() => s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'approve' }), 'invalid_owner');
      assert.equal(issueCount(), before, 'the failed approval created no issue');
      assert.equal(s.proposals.get({ actorId: lead, proposalId: proposal.id }).status, 'pending', 'the proposal is still pending');
    } finally {
      ws.db.prepare("UPDATE actors SET status = 'active' WHERE id = ?").run(worker);
    }
  });
});
