import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DomainError, type ErrorCode } from '../src/identity/errors.js';
import { startHttpHost, type RunningHttpHost } from '../src/mcp/http-host.js';
import { createServices, type Services } from '../src/services.js';
import { callTool, connectHttpClient, createTestWorkspace, errorCodeOf, type TestWorkspace } from './helpers/workspace.js';

function expectCode(fn: () => unknown, code: ErrorCode): void {
  assert.throws(fn, (error: unknown) => error instanceof DomainError && error.code === code, `expected ${code}`);
}

describe('T10 proposals: requests that a decision-maker approves before anything happens', () => {
  let ws: TestWorkspace;
  let s: Services;
  let coordinator: string; // central agent: propose
  let lead: string; // propose + approve, but may not decide its own proposal
  let backendAgent: string; // plain member, dispatch target
  let dana: string; // human approver
  let frontendRole: string;
  let backendRole: string;

  before(() => {
    ws = createTestWorkspace();
    s = createServices(ws.db);
    const project = ws.projectId;
    backendRole = ws.backendRoleId;
    frontendRole = ws.frontendRoleId;
    const coordRole = ws.admin.createRole(project, 'Coordinator', 'Central agent that files proposals.', ['propose']);
    const leadRole = ws.admin.createRole(project, 'Lead', 'Files and approves.', ['propose', 'approve']);
    const reviewerRole = ws.admin.createRole(project, 'Reviewer', 'Approves proposals.', ['approve']);
    const join = (roleId: string, name: string) => ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: project, roleId }).code, displayName: name }).actorId;
    coordinator = join(coordRole, 'Central');
    lead = join(leadRole, 'Lead');
    backendAgent = join(backendRole, 'Worker');
    dana = ws.admin.createHumanActor({ projectId: project, roleId: reviewerRole, displayName: 'Dana' });
  });

  after(() => {
    ws.close();
  });

  it('refuses to role names with unknown permissions', () => {
    expectCode(() => ws.admin.createRole(ws.projectId, 'Bad', 'x', ['fly' as 'propose']), 'invalid_input');
  });

  it('refuses a request from a member whose role has no propose permission', () => {
    expectCode(
      () => s.proposals.request({ actorId: backendAgent, kind: 'invite.new', payload: { roleId: backendRole } }),
      'scope_denied',
    );
  });

  it('approves an invitation request, and the requester claims the code once, which then joins', () => {
    const proposal = s.proposals.request({ actorId: coordinator, kind: 'invite.new', payload: { roleId: frontendRole } });
    assert.equal(proposal.status, 'pending');
    const approved = s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'approve', reason: 'Needed for the UI work.' });
    assert.equal(approved.status, 'approved');
    assert.equal(approved.decidedByActorId, dana);

    const claimed = s.proposals.claim({ actorId: coordinator, proposalId: proposal.id });
    assert.match(claimed.inviteCode, /^pgi_/);
    assert.equal(claimed.proposal.status, 'claimed');
    expectCode(() => s.proposals.claim({ actorId: coordinator, proposalId: proposal.id }), 'invalid_transition');

    const newcomer = s.identity.join({ inviteCode: claimed.inviteCode, displayName: 'Newcomer' });
    assert.equal(newcomer.role.id, frontendRole);
  });

  it('never stores the invitation code: neither the proposal row nor its result contains it', () => {
    const proposal = s.proposals.request({ actorId: coordinator, kind: 'invite.new', payload: { roleId: backendRole } });
    s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'approve' });
    const { inviteCode } = s.proposals.claim({ actorId: coordinator, proposalId: proposal.id });
    const dump = JSON.stringify(ws.db.prepare('SELECT * FROM proposals').all());
    assert.equal(dump.includes(inviteCode), false);
    assert.equal(dump.includes('pgi_'), false);
  });

  it('lets only the requester claim, and only after approval', () => {
    const proposal = s.proposals.request({ actorId: coordinator, kind: 'invite.new', payload: { roleId: backendRole } });
    expectCode(() => s.proposals.claim({ actorId: coordinator, proposalId: proposal.id }), 'invalid_transition');
    s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'approve' });
    expectCode(() => s.proposals.claim({ actorId: dana, proposalId: proposal.id }), 'scope_denied');
  });

  it('refuses a decision by someone without approve permission, and by the requester even with approve permission', () => {
    const proposal = s.proposals.request({ actorId: coordinator, kind: 'invite.new', payload: { roleId: backendRole } });
    expectCode(() => s.proposals.decide({ actorId: backendAgent, proposalId: proposal.id, decision: 'approve' }), 'scope_denied');
    expectCode(() => s.proposals.decide({ actorId: coordinator, proposalId: proposal.id, decision: 'approve' }), 'scope_denied');

    const own = s.proposals.request({ actorId: lead, kind: 'invite.new', payload: { roleId: backendRole } });
    expectCode(() => s.proposals.decide({ actorId: lead, proposalId: own.id, decision: 'approve' }), 'scope_denied');
    const decided = s.proposals.decide({ actorId: dana, proposalId: own.id, decision: 'approve' });
    assert.equal(decided.status, 'approved');
  });

  it('records a rejection with its reason, and a rejected proposal cannot be claimed', () => {
    const proposal = s.proposals.request({ actorId: coordinator, kind: 'invite.new', payload: { roleId: backendRole } });
    const rejected = s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'reject', reason: 'Not this quarter.' });
    assert.equal(rejected.status, 'rejected');
    assert.equal(rejected.decisionReason, 'Not this quarter.');
    expectCode(() => s.proposals.claim({ actorId: coordinator, proposalId: proposal.id }), 'invalid_transition');
    expectCode(() => s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'approve' }), 'invalid_transition');
  });

  it('has no expiry: the proposals table carries no expiry column', () => {
    const columns = (ws.db.prepare('PRAGMA table_info(proposals)').all() as { name: string }[]).map((c) => c.name);
    assert.equal(columns.some((name) => /expir/i.test(name)), false);
  });

  it('dispatches a task at approval time, with the requester as creator, to an active agent in the same project only', () => {
    const human = ws.admin.createHumanActor({ projectId: ws.projectId, roleId: backendRole, displayName: 'Not an agent' });
    expectCode(
      () => s.proposals.request({ actorId: coordinator, kind: 'task.dispatch', payload: { ownerActorId: human, title: 't', goal: 'g', acceptance: 'a' } }),
      'invalid_owner',
    );
    const other = ws.admin.createProject('Elsewhere');
    const outsider = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: other, roleId: ws.admin.createRole(other, 'x', 'x') }).code, displayName: 'Out' }).actorId;
    expectCode(
      () => s.proposals.request({ actorId: coordinator, kind: 'task.dispatch', payload: { ownerActorId: outsider, title: 't', goal: 'g', acceptance: 'a' } }),
      'invalid_owner',
    );

    const proposal = s.proposals.request({
      actorId: coordinator,
      kind: 'task.dispatch',
      payload: { ownerActorId: backendAgent, reviewerActorId: dana, title: 'Dispatched', goal: 'Do the thing.', acceptance: 'It is done.' },
    });
    const executed = s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'approve' });
    assert.equal(executed.status, 'executed');
    const issueId = executed.result?.['issue_id'] as string;
    const issue = s.issues.getIssue({ actorId: backendAgent, issueId });
    assert.equal(issue.ownerActorId, backendAgent);
    assert.equal(issue.createdByActorId, coordinator);
    assert.equal(issue.reviewerActorId, dana);
    assert.equal(issue.status, 'open');
  });

  it('hands over issues through an approved takeover proposal, and the successor joins with the claimed code', () => {
    const issue = s.issues.createDispatchedIssue({ actorId: lead, ownerActorId: backendAgent, title: 'Handover via proposal', goal: 'g', acceptance: 'a' });
    const proposal = s.proposals.request({
      actorId: coordinator,
      kind: 'invite.takeover',
      payload: { roleId: backendRole, fromActorId: backendAgent, issueIds: [issue.id] },
    });
    s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'approve', reason: 'Worker is reassigned.' });
    const claimed = s.proposals.claim({ actorId: coordinator, proposalId: proposal.id });
    assert.deepEqual(claimed.proposal.result?.['issue_ids'], [issue.id]);

    const successor = s.identity.join({ inviteCode: claimed.inviteCode, mode: 'takeover', displayName: 'Successor' }).actorId;
    assert.equal(s.issues.getIssue({ actorId: successor, issueId: issue.id }).ownerActorId, successor);
    expectCode(
      () => s.issues.transition({ actorId: backendAgent, issueId: issue.id, action: 'accept', expectedVersion: 2, expectedAssignmentVersion: 2 }),
      'scope_denied',
    );
  });

  it('refuses a takeover proposal for an issue the named predecessor does not own', () => {
    const issue = s.issues.createIssue({ actorId: lead, ownerActorId: lead, title: 'Not theirs', goal: 'g', acceptance: 'a' });
    expectCode(
      () => s.proposals.request({ actorId: coordinator, kind: 'invite.takeover', payload: { roleId: backendRole, fromActorId: backendAgent, issueIds: [issue.id] } }),
      'invalid_owner',
    );
  });

  it('shows approvers every proposal in the project, and everyone else only their own', () => {
    const mine = s.proposals.request({ actorId: coordinator, kind: 'invite.new', payload: { roleId: backendRole } });
    const forCoordinator = s.proposals.list({ actorId: coordinator, limit: 100 }).items.map((p) => p.id);
    assert.ok(forCoordinator.includes(mine.id));
    assert.ok(forCoordinator.every((id) => s.proposals.get({ actorId: coordinator, proposalId: id }).requestedByActorId === coordinator));
    const forDana = s.proposals.list({ actorId: dana, limit: 100 }).items.map((p) => p.id);
    assert.ok(forDana.includes(mine.id) && forDana.length > forCoordinator.length);
    expectCode(() => s.proposals.get({ actorId: backendAgent, proposalId: mine.id }), 'not_found');
  });

  it('notifies the requester in its inbox when a proposal is decided', () => {
    const proposal = s.proposals.request({ actorId: coordinator, kind: 'invite.new', payload: { roleId: backendRole } });
    s.proposals.decide({ actorId: dana, proposalId: proposal.id, decision: 'approve' });
    const notice = (ws.db.prepare("SELECT kind FROM inbox WHERE recipient_actor_id = ? AND kind = 'proposal.approved' ORDER BY id DESC LIMIT 1").get(coordinator) as { kind: string } | undefined);
    assert.equal(notice?.kind, 'proposal.approved');
  });
});

describe('T10 proposals over MCP and the admin API', () => {
  let ws: TestWorkspace;
  let host: RunningHttpHost;
  const ADMIN = 'proposal-admin-token-0123456789abcdef';
  let coordinatorCap: string;
  let coordinatorId: string;
  let danaId: string;
  let backendRole: string;

  before(async () => {
    ws = createTestWorkspace();
    backendRole = ws.backendRoleId;
    host = await startHttpHost({ db: ws.db, adminToken: ADMIN });
    const coordRole = ws.admin.createRole(ws.projectId, 'Coordinator', 'Central agent.', ['propose']);
    const reviewerRole = ws.admin.createRole(ws.projectId, 'Reviewer', 'Approver.', ['approve']);
    danaId = ws.admin.createHumanActor({ projectId: ws.projectId, roleId: reviewerRole, displayName: 'Dana' });
    const joined = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: coordRole }).code, displayName: 'Central' });
    coordinatorId = joined.actorId;
    coordinatorCap = joined.sessionCapability;
  });

  after(async () => {
    await host.close();
    ws.close();
  });

  it('a central agent files a request over MCP, the approver decides through the admin API, and the agent claims the code over MCP', async () => {
    const { client } = await connectHttpClient(host.url, 'central');
    try {
      const filed = await callTool(client, 'proposal.request', { session_capability: coordinatorCap, kind: 'invite.new', role_id: backendRole });
      assert.equal(filed.isError, false, filed.rawText);
      assert.equal(filed.data['status'], 'pending');
      const proposalId = filed.data['proposal_id'] as string;

      const decided = await fetch(`${host.baseUrl}/api/proposals/${proposalId}/decide`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ actorId: danaId, decision: 'approve', reason: 'Approved in review.' }),
      });
      assert.equal(decided.status, 200);
      assert.equal(((await decided.json()) as { status: string }).status, 'approved');

      const listed = await callTool(client, 'proposal.list', { session_capability: coordinatorCap });
      assert.ok((listed.data['items'] as { proposal_id: string; status: string }[]).some((p) => p.proposal_id === proposalId && p.status === 'approved'));

      const claimed = await callTool(client, 'proposal.claim', { session_capability: coordinatorCap, proposal_id: proposalId });
      assert.equal(claimed.isError, false, claimed.rawText);
      const code = claimed.data['invite_code'] as string;
      assert.match(code, /^pgi_/);

      const newcomer = await connectHttpClient(host.url, 'newcomer');
      try {
        const joined = await callTool(newcomer.client, 'workspace.join', { invite_code: code, display_name: 'Newcomer' });
        assert.equal(joined.isError, false, joined.rawText);
        assert.equal((joined.data['role'] as { name: string }).name, 'Backend');
      } finally {
        await newcomer.client.close();
      }
    } finally {
      await client.close();
    }
  });

  it('refuses a central agent that tries to decide over the admin API with its own actor', async () => {
    const { client } = await connectHttpClient(host.url, 'central-2');
    try {
      const filed = await callTool(client, 'proposal.request', { session_capability: coordinatorCap, kind: 'invite.new', role_id: backendRole });
      const response = await fetch(`${host.baseUrl}/api/proposals/${filed.data['proposal_id'] as string}/decide`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ actorId: coordinatorId, decision: 'approve' }),
      });
      assert.equal(response.status, 403);
      assert.equal(errorCodeOf({ isError: true, data: (await response.json()) as Record<string, unknown>, rawText: '' }), 'scope_denied');
    } finally {
      await client.close();
    }
  });

  it('an MCP proposal.decide from a member without approve permission is refused with scope_denied', async () => {
    const { client } = await connectHttpClient(host.url, 'central-3');
    try {
      const filed = await callTool(client, 'proposal.request', { session_capability: coordinatorCap, kind: 'invite.new', role_id: backendRole });
      const attempt = await callTool(client, 'proposal.decide', { session_capability: coordinatorCap, proposal_id: filed.data['proposal_id'] as string, decision: 'approve' });
      assert.equal(errorCodeOf(attempt), 'scope_denied');
    } finally {
      await client.close();
    }
  });
});

describe('T10 role permissions can be changed by the administrator, and the change takes effect at once', () => {
  let ws: TestWorkspace;
  let host: RunningHttpHost;
  const ADMIN = 'role-perm-admin-token-0123456789abcdef';

  before(async () => {
    ws = createTestWorkspace();
    host = await startHttpHost({ db: ws.db, adminToken: ADMIN });
  });

  after(async () => {
    await host.close();
    ws.close();
  });

  async function patch(roleId: string, body: unknown, token = ADMIN): Promise<{ status: number; json: Record<string, unknown> }> {
    const response = await fetch(`${host.baseUrl}/api/roles/${roleId}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  }

  it('grants propose to an existing role, so its members can file proposals straight away, and records the change', async () => {
    const role = ws.admin.createRole(ws.projectId, 'Ops', 'Operations.');
    const member = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: role }).code, displayName: 'Ops agent' }).actorId;
    const services = createServices(ws.db);
    expectCode(() => services.proposals.request({ actorId: member, kind: 'invite.new', payload: { roleId: ws.backendRoleId } }), 'scope_denied');

    const changed = await patch(role, { projectId: ws.projectId, permissions: ['propose'] });
    assert.equal(changed.status, 200);
    assert.deepEqual(changed.json['permissions'], ['propose']);
    const filed = services.proposals.request({ actorId: member, kind: 'invite.new', payload: { roleId: ws.backendRoleId } });
    assert.equal(filed.status, 'pending');

    const event = ws.db.prepare("SELECT payload FROM events WHERE type = 'role.permissions_changed' ORDER BY id DESC LIMIT 1").get() as { payload: string };
    assert.deepEqual(JSON.parse(event.payload), { role_id: role, before: [], after: ['propose'] });
  });

  it('refuses an unknown permission with 400, and a role from another project with 404', async () => {
    const role = ws.admin.createRole(ws.projectId, 'Strict', 'x');
    assert.equal((await patch(role, { projectId: ws.projectId, permissions: ['fly'] })).status, 400);
    const other = ws.admin.createProject('Elsewhere');
    assert.equal((await patch(role, { projectId: other, permissions: ['approve'] })).status, 404);
  });

  it('refuses the change without the admin token', async () => {
    const role = ws.admin.createRole(ws.projectId, 'Guarded', 'x');
    assert.equal((await patch(role, { projectId: ws.projectId, permissions: ['approve'] }, 'wrong-token-value-000000000000')).status, 401);
  });
});
