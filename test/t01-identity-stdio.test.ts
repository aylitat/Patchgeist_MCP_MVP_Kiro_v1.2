import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import {
  callTool,
  createTestWorkspace,
  errorCodeOf,
  type TestWorkspace,
} from './helpers/workspace.js';

/** Compiled stdio entry. Each connection below starts its own server process, as an IDE does per chat. */
const STDIO_ENTRY = resolve(import.meta.dirname, '../src/mcp/stdio-main.js');

interface StdioChat {
  readonly client: Client;
  stderrText(): string;
}

async function launchChat(dbPath: string, name: string): Promise<StdioChat> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [STDIO_ENTRY],
    env: { ...(process.env as Record<string, string>), PATCHGEIST_DB_PATH: dbPath },
    stderr: 'pipe',
  });
  const chunks: string[] = [];
  transport.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(transport);
  return { client, stderrText: () => chunks.join('') };
}

describe('T01 identity isolation over stdio, one server process per chat, one shared SQLite file', () => {
  let ws: TestWorkspace;
  const openChats: StdioChat[] = [];

  async function launch(name: string): Promise<StdioChat> {
    const chat = await launchChat(ws.dbPath, name);
    openChats.push(chat);
    return chat;
  }

  before(() => {
    ws = createTestWorkspace();
  });

  after(async () => {
    for (const chat of openChats) await chat.client.close().catch(() => undefined);
    ws.close();
  });

  it('gives two server processes on one database distinct actors, and each process resolves only its own capability', async () => {
    const inviteA = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const inviteB = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId });
    const chatA = await launch('stdio-chat-A');
    const chatB = await launch('stdio-chat-B');

    const joinA = await callTool(chatA.client, 'workspace.join', { invite_code: inviteA.code, mode: 'new', display_name: 'Backend-stdio', client_label: 'stdio A' });
    const joinB = await callTool(chatB.client, 'workspace.join', { invite_code: inviteB.code, mode: 'new', display_name: 'Frontend-stdio', client_label: 'stdio B' });
    assert.equal(joinA.isError, false, joinA.rawText);
    assert.equal(joinB.isError, false, joinB.rawText);
    assert.notEqual(joinA.data['actor_id'], joinB.data['actor_id']);

    const whoamiA = await callTool(chatA.client, 'workspace.whoami', { session_capability: joinA.data['session_capability'] as string });
    const whoamiB = await callTool(chatB.client, 'workspace.whoami', { session_capability: joinB.data['session_capability'] as string });
    assert.equal(whoamiA.data['actor_id'], joinA.data['actor_id']);
    assert.equal(whoamiB.data['actor_id'], joinB.data['actor_id']);
    assert.equal((whoamiB.data['role'] as { name: string }).name, 'Frontend');

    const anonymous = await callTool(chatA.client, 'workspace.whoami', {});
    assert.equal(errorCodeOf(anonymous), 'session_required');
  });

  it('lets two processes race one invitation and admits exactly one', async () => {
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const racers = await Promise.all([launch('race-1'), launch('race-2')]);
    const outcomes = await Promise.all(
      racers.map((chat, index) => callTool(chat.client, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: `Race-${index}` })),
    );
    assert.equal(outcomes.filter((outcome) => !outcome.isError).length, 1);
    assert.equal(outcomes.filter((outcome) => errorCodeOf(outcome) === 'invite_used').length, 1);
  });

  it('keeps identity across a full restart of every server process', async () => {
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const before = await launch('pre-restart');
    const joined = await callTool(before.client, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: 'Survivor' });
    const capability = joined.data['session_capability'] as string;
    await before.client.close();

    const after = await launch('post-restart');
    const whoami = await callTool(after.client, 'workspace.whoami', { session_capability: capability });
    assert.equal(whoami.data['actor_id'], joined.data['actor_id']);
  });

  it('writes no invitation code or capability to stderr', async () => {
    const invite = ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId });
    const chat = await launch('log-check');
    const joined = await callTool(chat.client, 'workspace.join', { invite_code: invite.code, mode: 'new', display_name: 'Logged' });
    await callTool(chat.client, 'workspace.whoami', { session_capability: joined.data['session_capability'] as string });
    const logs = chat.stderrText() + openChats.map((c) => c.stderrText()).join('');
    assert.equal(logs.includes(invite.code), false);
    assert.equal(logs.includes(joined.data['session_capability'] as string), false);
  });
});
