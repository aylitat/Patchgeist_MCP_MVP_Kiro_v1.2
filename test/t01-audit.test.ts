import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { FileAuditSink, type AuditEntry } from '../src/audit/audit-log.js';
import { IdentityService } from '../src/identity/identity-service.js';
import { startHttpHost, type RunningHttpHost } from '../src/mcp/http-host.js';
import { callTool, connectHttpClient, createTestWorkspace, type TestWorkspace } from './helpers/workspace.js';

const STDIO_ENTRY = resolve(import.meta.dirname, '../src/mcp/stdio-main.js');

function readAudit(path: string): AuditEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as AuditEntry);
}

describe('T01 audit log (HTTP transport)', () => {
  let ws: TestWorkspace;
  let host: RunningHttpHost;
  let auditPath: string;
  let auditDir: string;

  before(async () => {
    ws = createTestWorkspace();
    auditDir = mkdtempSync(join(tmpdir(), 'patchgeist-audit-'));
    auditPath = join(auditDir, 'audit.jsonl');
    host = await startHttpHost({ db: ws.db, audit: new FileAuditSink(auditPath) });
  });

  after(async () => {
    await host.close();
    ws.close();
    rmSync(auditDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('records join, whoami, refused calls and bad bearer tokens with actor ids and no secrets', async () => {
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const { client } = await connectHttpClient(host.url, 'audit-chat');
    const joined = await callTool(client, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: 'Audited' });
    const capability = joined.data['session_capability'] as string;
    await callTool(client, 'workspace.whoami', { session_capability: capability });
    await callTool(client, 'workspace.whoami', {});
    await client.close();
    await assert.rejects(connectHttpClient(host.url, 'bad-bearer', { Authorization: 'Bearer pgs_unknown_capability_value_0000' }));

    const entries = readAudit(auditPath);
    const join = entries.find((e) => e.tool === 'workspace.join');
    assert.ok(join, 'join must be audited');
    assert.equal(join.outcome, 'ok');
    assert.equal(join.transport, 'http');
    assert.equal(join.actor_id, joined.data['actor_id']);
    assert.equal(join.pid, process.pid);

    const whoamiOk = entries.find((e) => e.tool === 'workspace.whoami' && e.outcome === 'ok');
    assert.equal(whoamiOk?.actor_id, joined.data['actor_id']);
    assert.equal(whoamiOk?.app_session_id, joined.data['app_session_id']);

    const whoamiRefused = entries.find((e) => e.tool === 'workspace.whoami' && e.outcome === 'error');
    assert.equal(whoamiRefused?.error_code, 'session_required');
    assert.equal(whoamiRefused?.actor_id, undefined);

    assert.ok(entries.some((e) => e.tool === 'http.auth' && e.error_code === 'unauthorized'));

    const raw = readFileSync(auditPath, 'utf8');
    assert.equal(raw.includes(invite.code), false, 'audit must not contain invite codes');
    assert.equal(raw.includes(capability), false, 'audit must not contain session capabilities');
  });
  it('names the caller on a refused call that had a valid capability', async () => {
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const { client } = await connectHttpClient(host.url, 'audit-refused');
    const joined = await callTool(client, 'workspace.join', { invite_code: invite.code, display_name: 'Refuser' });
    const capability = joined.data['session_capability'] as string;
    const created = await callTool(client, 'issue.create', { session_capability: capability, title: 'Audit me', goal: 'g', acceptance: 'a' });
    const issueId = created.data['issue_id'] as string;
    const stale = await callTool(client, 'issue.update', { session_capability: capability, issue_id: issueId, action: 'accept', expected_version: 99, expected_assignment_version: 1 });
    assert.equal(stale.isError, true);
    await client.close();

    const refused = readAudit(auditPath).find((e) => e.tool === 'issue.update' && e.outcome === 'error' && e.error_code === 'version_conflict');
    assert.ok(refused, 'the refused update is recorded');
    assert.equal(refused.actor_id, joined.data['actor_id'], 'the refusal names the caller');
    assert.equal(refused.app_session_id, joined.data['app_session_id']);
    assert.equal(readFileSync(auditPath, 'utf8').includes(capability), false, 'the capability itself is never logged');
  });});

describe('T01 audit log (stdio, one process per launch)', () => {
  let ws: TestWorkspace;
  let auditPath: string;
  let auditDir: string;

  before(() => {
    ws = createTestWorkspace();
    auditDir = mkdtempSync(join(tmpdir(), 'patchgeist-audit-stdio-'));
    auditPath = join(auditDir, 'audit.jsonl');
  });

  after(() => {
    ws.close();
    rmSync(auditDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('writes each stdio process pid to the audit file for its own calls', async () => {
    const inviteA = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const inviteB = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId });
    const launch = async (name: string) => {
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [STDIO_ENTRY],
        env: { ...(process.env as Record<string, string>), PATCHGEIST_DB_PATH: ws.dbPath, PATCHGEIST_AUDIT_LOG: auditPath },
        stderr: 'pipe',
      });
      const client = new Client({ name, version: '1.0.0' });
      await client.connect(transport);
      return { client, pid: transport.pid };
    };
    const chatA = await launch('audit-stdio-A');
    const chatB = await launch('audit-stdio-B');
    try {
      const joinA = await callTool(chatA.client, 'workspace.join', { invite_code: inviteA.code, mode: 'new', display_name: 'A' });
      const joinB = await callTool(chatB.client, 'workspace.join', { invite_code: inviteB.code, mode: 'new', display_name: 'B' });
      assert.equal(joinA.isError, false);
      assert.equal(joinB.isError, false);

      const entries = readAudit(auditPath);
      const recA = entries.find((e) => e.actor_id === joinA.data['actor_id']);
      const recB = entries.find((e) => e.actor_id === joinB.data['actor_id']);
      assert.ok(recA && recB);
      assert.equal(recA.transport, 'stdio');
      assert.notEqual(recA.pid, recB.pid, 'two chats launched separately must show two process ids');
      assert.equal(recA.pid, chatA.pid);
      assert.equal(recB.pid, chatB.pid);
      assert.ok(recA.ppid > 0);
    } finally {
      await chatA.client.close().catch(() => undefined);
      await chatB.client.close().catch(() => undefined);
    }
  });
});
