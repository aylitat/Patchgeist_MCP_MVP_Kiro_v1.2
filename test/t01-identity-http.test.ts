import { writeFileSync, mkdirSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/client';
import { startHttpHost, type RunningHttpHost } from '../src/mcp/http-host.js';
import { IdentityService } from '../src/identity/identity-service.js';
import {
  callTool,
  connectHttpClient,
  createTestWorkspace,
  errorCodeOf,
  type TestWorkspace,
} from './helpers/workspace.js';

const EVIDENCE_DIR = resolve(import.meta.dirname, '../../docs/evidence');

function actorCount(ws: TestWorkspace): number {
  return (ws.db.prepare('SELECT COUNT(*) AS n FROM actors').get() as { n: number }).n;
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

describe('T01 identity isolation over Streamable HTTP (real MCP SDK client)', () => {
  let ws: TestWorkspace;
  let host: RunningHttpHost;
  const openClients: Client[] = [];

  async function connect(name: string, headers?: Record<string, string>): Promise<Client> {
    const { client } = await connectHttpClient(host.url, name, headers);
    openClients.push(client);
    return client;
  }

  before(async () => {
    ws = createTestWorkspace();
    host = await startHttpHost({ db: ws.db });
  });

  after(async () => {
    for (const client of openClients) await client.close().catch(() => undefined);
    await host.close();
    ws.close();
  });

  it('advertises workspace.join and workspace.whoami with strict input schemas', async () => {
    const client = await connect('schema-probe');
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      'inbox.ack', 'issue.add_dependency', 'issue.create', 'issue.get', 'issue.reply', 'issue.update',
      'proposal.claim', 'proposal.decide', 'proposal.list', 'proposal.request',
      'topic.create', 'topic.get', 'topic.reply', 'workspace.join', 'workspace.members', 'workspace.sync', 'workspace.whoami',
    ]);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.additionalProperties, false, `${tool.name} must reject unknown fields`);
    }
  });

  it('gives two chats on the same role distinct actors, sessions and identities', async () => {
    const inviteA = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const inviteB = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const chatA = await connect('ide-chat-A');
    const chatB = await connect('ide-chat-B');

    const joinA = await callTool(chatA, 'workspace.join', {
      invite_code: inviteA.code,
      mode: 'new',
      display_name: 'Backend-A',
      client_label: 'IDE chat A',
    });
    const joinB = await callTool(chatB, 'workspace.join', {
      invite_code: inviteB.code,
      mode: 'new',
      display_name: 'Backend-B',
      client_label: 'IDE chat B',
    });
    assert.equal(joinA.isError, false, joinA.rawText);
    assert.equal(joinB.isError, false, joinB.rawText);

    const capA = joinA.data['session_capability'] as string;
    const capB = joinB.data['session_capability'] as string;
    assert.notEqual(joinA.data['actor_id'], joinB.data['actor_id']);
    assert.notEqual(joinA.data['app_session_id'], joinB.data['app_session_id']);
    assert.equal((joinA.data['role'] as { id: string }).id, ws.backendRoleId);
    assert.equal((joinB.data['role'] as { id: string }).id, ws.backendRoleId);

    const whoamiA = await callTool(chatA, 'workspace.whoami', { session_capability: capA });
    const whoamiB = await callTool(chatB, 'workspace.whoami', { session_capability: capB });
    assert.equal(whoamiA.data['actor_id'], joinA.data['actor_id']);
    assert.equal(whoamiB.data['actor_id'], joinB.data['actor_id']);
  });

  it('refuses a call with no capability even after another chat has joined on the same connection', async () => {
    const invite1 = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const invite2 = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId });
    const shared = await connect('shared-connection');

    const first = await callTool(shared, 'workspace.join', { invite_code: invite1.code, mode: 'new', display_name: 'First' });
    const second = await callTool(shared, 'workspace.join', { invite_code: invite2.code, mode: 'new', display_name: 'Second' });
    assert.notEqual(first.data['actor_id'], second.data['actor_id']);

    const anonymous = await callTool(shared, 'workspace.whoami', {});
    assert.equal(anonymous.isError, true);
    assert.equal(errorCodeOf(anonymous), 'session_required');

    const stillFirst = await callTool(shared, 'workspace.whoami', { session_capability: first.data['session_capability'] as string });
    assert.equal(stillFirst.data['actor_id'], first.data['actor_id'], 'the earlier chat keeps its own identity');
  });

  it('rejects a forged actor_id argument at the schema, and never resolves to the named actor', async () => {
    const inviteA = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const inviteB = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId });
    const chatA = await connect('forgery-A');
    const chatB = await connect('forgery-B');
    const joinA = await callTool(chatA, 'workspace.join', { invite_code: inviteA.code, mode: 'new', display_name: 'A' });
    const joinB = await callTool(chatB, 'workspace.join', { invite_code: inviteB.code, mode: 'new', display_name: 'B' });

    const forged = await callTool(chatA, 'workspace.whoami', {
      session_capability: joinA.data['session_capability'] as string,
      actor_id: joinB.data['actor_id'] as string,
    });
    assert.equal(forged.isError, true, 'extra actor_id must fail validation');
    assert.doesNotMatch(forged.rawText, new RegExp(joinB.data['actor_id'] as string));

    const forgedJoin = await callTool(chatA, 'workspace.join', {
      invite_code: inviteB.code,
      mode: 'new',
      display_name: 'Forged',
      role_id: ws.backendRoleId,
    });
    assert.equal(forgedJoin.isError, true, 'extra role_id on join must fail validation');
  });

  it('redeems an invitation exactly once when several chats race with the same code', async () => {
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const racers = await Promise.all([1, 2, 3].map((n) => connect(`racer-${n}`)));
    const outcomes = await Promise.all(
      racers.map((client, index) =>
        callTool(client, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: `Racer-${index + 1}` }),
      ),
    );
    const winners = outcomes.filter((outcome) => !outcome.isError);
    const losers = outcomes.filter((outcome) => outcome.isError);
    assert.equal(winners.length, 1, 'exactly one chat may consume the invitation');
    for (const loser of losers) assert.equal(errorCodeOf(loser), 'invite_used');

    const replay = await callTool(racers[0]!, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: 'Replay' });
    assert.equal(errorCodeOf(replay), 'invite_used');
  });

  it('rejects an expired invitation without creating an actor', async () => {
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId, ttlMs: 1 });
    await sleep(20);
    const before = actorCount(ws);
    const chat = await connect('expired-chat');
    const outcome = await callTool(chat, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: 'Late' });
    assert.equal(errorCodeOf(outcome), 'invite_expired');
    assert.equal(actorCount(ws), before);
  });

  it('rejects an unknown invitation code', async () => {
    const chat = await connect('unknown-code');
    const outcome = await callTool(chat, 'workspace.join', {
      invite_code: 'pgi_this_code_was_never_issued_0000000000',
      mode: 'new',
      display_name: 'Nobody',
    });
    assert.equal(errorCodeOf(outcome), 'unauthorized');
  });

  it('lets a reconnecting chat resume its own actor with its saved capability, and creates no new actor', async () => {
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const first = await connect('resume-first');
    const joined = await callTool(first, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: 'Resumer' });
    const capability = joined.data['session_capability'] as string;
    await first.close();

    const countBefore = actorCount(ws);
    const resumed = await connect('resume-second');
    const whoami = await callTool(resumed, 'workspace.whoami', { session_capability: capability });
    assert.equal(whoami.data['actor_id'], joined.data['actor_id']);
    assert.equal(actorCount(ws), countBefore);

    const freshChat = await connect('fresh-chat');
    const noInheritance = await callTool(freshChat, 'workspace.whoami', {});
    assert.equal(errorCodeOf(noInheritance), 'session_required');
  });

  it('rejects revoked and expired capabilities', async () => {
    const inviteRevoked = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const inviteExpired = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const chat = await connect('revocation-chat');
    const revoked = await callTool(chat, 'workspace.join', { invite_code: inviteRevoked.code, mode: 'new', display_name: 'Revoked' });
    const expired = await callTool(chat, 'workspace.join', { invite_code: inviteExpired.code, mode: 'new', display_name: 'Expired' });

    ws.admin.revokeSession(revoked.data['app_session_id'] as string);
    const revokedCheck = await callTool(chat, 'workspace.whoami', { session_capability: revoked.data['session_capability'] as string });
    assert.equal(errorCodeOf(revokedCheck), 'unauthorized');

    ws.db
      .prepare('UPDATE app_sessions SET expires_at = ? WHERE id = ?')
      .run('2000-01-01T00:00:00.000Z', expired.data['app_session_id'] as string);
    const expiredCheck = await callTool(chat, 'workspace.whoami', { session_capability: expired.data['session_capability'] as string });
    assert.equal(errorCodeOf(expiredCheck), 'session_expired');
  });

  it('accepts a capability from the Authorization header and refuses conflicting credentials', async () => {
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId });
    const bootstrap = await connect('bearer-bootstrap');
    const joined = await callTool(bootstrap, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: 'Bearer' });
    const capability = joined.data['session_capability'] as string;

    const otherInvite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId });
    const other = await callTool(bootstrap, 'workspace.join', { invite_code: otherInvite.code, mode: 'new', display_name: 'Other' });
    const otherCapability = other.data['session_capability'] as string;

    const headerChat = await connect('bearer-chat', { Authorization: `Bearer ${capability}` });
    const implicit = await callTool(headerChat, 'workspace.whoami', {});
    assert.equal(implicit.data['actor_id'], joined.data['actor_id']);

    const conflicting = await callTool(headerChat, 'workspace.whoami', { session_capability: otherCapability });
    assert.equal(conflicting.isError, true);
    assert.equal(errorCodeOf(conflicting), 'unauthorized');
  });

  it('fails the HTTP request itself when the Bearer token is unknown', async () => {
    await assert.rejects(connectHttpClient(host.url, 'bad-bearer', { Authorization: 'Bearer pgs_not_a_real_capability_value_000' }));
  });

  it('refuses requests whose Host or Origin is not loopback (DNS rebinding guard)', async () => {
    const port = Number(new URL(host.url).port);
    const status = (headers: Record<string, string>) =>
      new Promise<number>((done, fail) => {
        const req = httpRequest(
          { host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } },
          (res) => {
            res.resume();
            done(res.statusCode ?? 0);
          },
        );
        req.on('error', fail);
        req.end('{}');
      });
    assert.equal(await status({ host: 'evil.example' }), 403);
    assert.equal(await status({ host: `127.0.0.1:${port}`, origin: 'https://evil.example' }), 403);
  });

  it('records what the SDK and transport actually do (stateless handler, no session id header)', async () => {
    const response = await fetch(host.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw-probe', version: '0.0.0' } },
      }),
    });
    const client = await connect('observation-chat');
    const { tools } = await client.listTools();
    const observation = {
      recorded_at: new Date().toISOString(),
      sdk: '@modelcontextprotocol/server@2.4.0 / @modelcontextprotocol/client@2.4.0',
      raw_initialize_status: response.status,
      raw_initialize_mcp_session_id_header: response.headers.get('mcp-session-id'),
      negotiated_protocol_version: client.getNegotiatedProtocolVersion(),
      server_version: client.getServerVersion(),
      tools: tools.map((tool) => tool.name),
    };
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(resolve(EVIDENCE_DIR, 't01-http-observations.json'), JSON.stringify(observation, null, 2) + '\n');
    assert.equal(response.status, 200);
    assert.equal(observation.raw_initialize_mcp_session_id_header, null);
  });
});
