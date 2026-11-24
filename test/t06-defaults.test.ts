import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { IdentityService } from '../src/identity/identity-service.js';
import { IssueService } from '../src/work/issue-service.js';
import { startHttpHost, type RunningHttpHost } from '../src/mcp/http-host.js';
import { callTool, connectHttpClient, createTestWorkspace, errorCodeOf, type TestWorkspace } from './helpers/workspace.js';

/**
 * Optional inputs have explicit defaults, so an agent that leaves them out is not
 * blocked. Required inputs still fail, and the failure names the field.
 */
describe('MCP defaults: optional inputs are filled in, required ones are still enforced', () => {
  let ws: TestWorkspace;
  let host: RunningHttpHost;
  let owner: string;
  const clients: Awaited<ReturnType<typeof connectHttpClient>>['client'][] = [];

  async function chat(name: string) {
    const { client } = await connectHttpClient(host.url, name);
    clients.push(client);
    return client;
  }

  before(async () => {
    ws = createTestWorkspace();
    host = await startHttpHost({ db: ws.db });
    owner = new IdentityService(ws.db).join({ inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId }).code, displayName: 'Owner' }).actorId;
  });

  after(async () => {
    for (const c of clients) await c.close().catch(() => undefined);
    await host.close();
    ws.close();
  });

  it('joins without mode or display_name: mode is new and the name is the client label', async () => {
    const client = await chat('defaults-1');
    const joined = await callTool(client, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code, client_label: 'chat A' });
    assert.equal(joined.isError, false, joined.rawText);
    const who = await callTool(client, 'workspace.whoami', { session_capability: joined.data['session_capability'] as string });
    assert.equal(who.data['display_name'], 'chat A');
    assert.equal((who.data['role'] as { name: string }).name, 'Backend');
  });

  it('joins with neither display_name nor client_label and receives a generated name', async () => {
    const client = await chat('defaults-2');
    const joined = await callTool(client, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code });
    assert.equal(joined.isError, false, joined.rawText);
    const who = await callTool(client, 'workspace.whoami', { session_capability: joined.data['session_capability'] as string });
    assert.match(String(who.data['display_name']), /^Agent-[0-9a-f]{6}$/);
  });

  it('does not let a missing mode turn a takeover code into a new join; the code stays unused', async () => {
    const issue = new IssueService(ws.db).createIssue({ actorId: owner, ownerActorId: owner, title: 'Handover', goal: 'g', acceptance: 'a' });
    const handed = ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId, fromActorId: owner, issueIds: [issue.id] });
    const client = await chat('defaults-takeover');
    const withoutMode = await callTool(client, 'workspace.join', { invite_code: handed.code });
    assert.equal(errorCodeOf(withoutMode), 'scope_denied', 'omitted mode means new, which a takeover code refuses');
    const withMode = await callTool(client, 'workspace.join', { invite_code: handed.code, mode: 'takeover' });
    assert.equal(withMode.isError, false, withMode.rawText);
  });
  it('creates an issue for the caller when owner_actor_id is omitted, and does not notify the caller', async () => {
    const client = await chat('defaults-owner');
    const joined = await callTool(client, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code, display_name: 'Self' });
    const capability = joined.data['session_capability'] as string;
    const callerId = joined.data['actor_id'] as string;
    const issue = await callTool(client, 'issue.create', { session_capability: capability, title: 'Mine', goal: 'g', acceptance: 'a' });
    assert.equal(issue.isError, false, issue.rawText);
    assert.equal(issue.data['owner_actor_id'], callerId);
    const sync = await callTool(client, 'workspace.sync', { session_capability: capability });
    assert.equal((sync.data['inbox'] as { items: unknown[] }).items.length, 0, 'the caller is not notified of its own issue');
  });

  it('names the missing required field when a required input is absent', async () => {
    const client = await chat('defaults-required');
    const missingInvite = await callTool(client, 'workspace.join', { display_name: 'Nobody' });
    assert.equal(missingInvite.isError, true);
    assert.match(missingInvite.rawText, /invite_code/);

    const joined = await callTool(client, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code, display_name: 'Req' });
    const capability = joined.data['session_capability'] as string;
    const created = await callTool(client, 'issue.create', { session_capability: capability, goal: 'g', acceptance: 'a' });
    assert.equal(created.isError, true);
    assert.match(created.rawText, /title/);

    const issue = await callTool(client, 'issue.create', { session_capability: capability, title: 'Versioned', goal: 'g', acceptance: 'a' });
    const noVersion = await callTool(client, 'issue.update', { session_capability: capability, issue_id: issue.data['issue_id'] as string, action: 'accept', expected_assignment_version: 1 });
    assert.equal(noVersion.isError, true);
    assert.match(noVersion.rawText, /expected_version/);
  });
});
