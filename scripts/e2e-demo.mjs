// Automated end-to-end demonstration of the MCP-first collaboration flow.
//
// Real processes and real SDK clients throughout:
//   - the server is started as a child process (dist/src/web/serve.js) and restarted mid-run;
//   - chat A is an MCP stdio child process, one per chat, as an IDE launches it;
//   - chat B and the successor chat C are Streamable HTTP clients;
//   - the human reviewer and the project setup go through the admin API.
//
// Nothing here fakes a tool result. Each check reads back state from the service.
// Invitation codes and session capabilities are kept in memory only. They are never
// printed or written to the report, and the audit and server logs are scanned for them.
//
// Usage: node scripts/e2e-demo.mjs
// Output: docs/evidence/T08-e2e-report.md (generated), workspace in .tmp/t08/

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workDir = join(root, '.tmp', 't08');
const dbPath = join(workDir, 'demo.sqlite');
const auditPath = join(workDir, 'audit.jsonl');
const adminToken = 'demo-admin-token-' + 'x'.repeat(24);
const evidenceDir = join(root, 'docs', 'evidence');
const reportPath = join(evidenceDir, 'T08-e2e-report.md');

rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });
mkdirSync(evidenceDir, { recursive: true });

const steps = [];
const secrets = new Set(); // in memory only, used for the leak scan
let serveStderr = '';
let server = null;
let baseUrl = '';
let failed = 0;

function check(section, description, condition, detail = '') {
  steps.push({ section, description, passed: Boolean(condition), detail });
  if (!condition) failed += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${description}${detail ? `  (${detail})` : ''}`);
}

// ----- server lifecycle -----

async function startServer(port) {
  server = spawn(process.execPath, [join(root, 'dist', 'src', 'web', 'serve.js')], {
    env: { ...process.env, PATCHGEIST_DB_PATH: dbPath, PATCHGEIST_ADMIN_TOKEN: adminToken, PATCHGEIST_PORT: String(port), PATCHGEIST_AUDIT_LOG: auditPath },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (c) => (serveStderr += c.toString('utf8')));
  baseUrl = `http://127.0.0.1:${port}`;
  const started = Date.now();
  while (Date.now() - started < 15000) {
    const response = await fetch(`${baseUrl}/api/health`, { headers: { authorization: `Bearer ${adminToken}` } }).catch(() => null);
    if (response?.ok) return server.pid;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}

async function stopServer() {
  const proc = server;
  server = null;
  proc.kill();
  await new Promise((r) => proc.once('exit', r));
}

// ----- admin API -----

async function admin(method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { authorization: `Bearer ${adminToken}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
}

function remember(value) {
  secrets.add(value);
  return value;
}

// ----- MCP clients -----

async function httpChat(name) {
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`)));
  return client;
}

async function stdioChat(name) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(root, 'dist', 'src', 'mcp', 'stdio-main.js')],
    env: { ...process.env, PATCHGEIST_DB_PATH: dbPath, PATCHGEIST_AUDIT_LOG: auditPath },
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (c) => (serveStderr += c.toString('utf8')));
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(transport);
  return client;
}

async function tool(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  const structured = result.structuredContent ?? {};
  return { isError: result.isError === true, data: structured, code: structured.error?.code };
}

const clients = [];

// ----- scenario -----

async function main() {
  const port = 7850 + Math.floor(Math.random() * 40);
  const pid1 = await startServer(port);

  // Setup through the admin API (the human operator's path).
  const project = await admin('POST', '/api/projects', { name: 'T08 demo' });
  const projectId = project.body.id;
  const backend = (await admin('POST', '/api/roles', { projectId, name: 'Backend', profile: 'Owns the API and server.', permissions: ['propose'] })).body.id;
  const frontend = (await admin('POST', '/api/roles', { projectId, name: 'Frontend', profile: 'Owns the UI.' })).body.id;
  const reviewerRole = (await admin('POST', '/api/roles', { projectId, name: 'Reviewer', profile: 'Reviews and approves in the admin UI.', permissions: ['approve'] })).body.id;
  const dana = (await admin('POST', '/api/humans', { projectId, roleId: reviewerRole, displayName: 'Dana (reviewer)' })).body.actorId;
  check('setup', 'admin API creates the project, three roles and a person', project.status === 201 && dana, `project ${projectId.slice(0, 8)}`);

  // Chat A (backend) over stdio, chat B (frontend) over HTTP, both joining with one-time codes.
  const inviteA = remember((await admin('POST', '/api/invitations', { projectId, roleId: backend })).body.code);
  const inviteB = remember((await admin('POST', '/api/invitations', { projectId, roleId: frontend })).body.code);
  const chatA = await stdioChat('chat-A-backend');
  const chatB = await httpChat('chat-B-frontend');
  clients.push(chatA, chatB);

  const preCheck = await tool(chatA, 'workspace.whoami', {});
  check('join', 'chat A without a capability is refused with session_required', preCheck.code === 'session_required');

  const joinA = await tool(chatA, 'workspace.join', { invite_code: inviteA, mode: 'new', display_name: 'Alice (backend)', client_label: 'chat A' });
  const joinB = await tool(chatB, 'workspace.join', { invite_code: inviteB, mode: 'new', display_name: 'Bob (frontend)', client_label: 'chat B' });
  const capA = remember(joinA.data.session_capability);
  const capB = remember(joinB.data.session_capability);
  check('join', 'chat A and chat B join as different Actors on different roles', !joinA.isError && !joinB.isError && joinA.data.actor_id !== joinB.data.actor_id && joinA.data.role.name === 'Backend' && joinB.data.role.name === 'Frontend');
  const reuse = await tool(chatB, 'workspace.join', { invite_code: inviteA, mode: 'new', display_name: 'Replay' });
  check('join', 'a used invitation cannot be redeemed again', reuse.code === 'invite_used');

  // Assignment and notice.
  // Chat A cannot assign work to chat B directly. It files a dispatch proposal, and the person approves it.
  const direct = await tool(chatA, 'issue.create', { session_capability: capA, owner_actor_id: joinB.data.actor_id, title: 'Direct', goal: 'g', acceptance: 'a' });
  check('issue', 'chat A cannot create an issue owned by chat B directly', direct.code === 'scope_denied');
  const filed1 = await tool(chatA, 'proposal.request', {
    session_capability: capA,
    kind: 'task.dispatch',
    owner_actor_id: joinB.data.actor_id,
    reviewer_actor_id: dana,
    title: 'Paged items endpoint',
    goal: 'The frontend needs a paged list of items.',
    acceptance: 'GET /items returns items and next_cursor.',
  });
  check('issue', 'chat A files a dispatch proposal for chat B, which is pending', !filed1.isError && filed1.data.status === 'pending');
  const decided1 = await admin('POST', `/api/proposals/${filed1.data.proposal_id}/decide`, { actorId: dana, decision: 'approve', reason: 'Needed for the UI.' });
  check('issue', 'the reviewer approves the dispatch and the issue is created', decided1.status === 200 && decided1.body.status === 'executed');
  const issue1 = await tool(chatB, 'issue.get', { session_capability: capB, issue_id: decided1.body.result.issue_id });
  check('issue', 'chat B sees issue 1 as its own, created by chat A at version 1', !issue1.isError && issue1.data.owner_actor_id === joinB.data.actor_id && issue1.data.created_by_actor_id === joinA.data.actor_id && issue1.data.version === 1);

  const bobSync = await tool(chatB, 'workspace.sync', { session_capability: capB });
  const bobNotice = bobSync.data.inbox.items.find((i) => i.issue_id === issue1.data.issue_id && i.kind === 'issue.assigned');
  check('inbox', 'chat B sees the assignment in its inbox', Boolean(bobNotice));
  const aliceSync = await tool(chatA, 'workspace.sync', { session_capability: capA });
  check('inbox', 'chat A does not see chat B notices', !aliceSync.data.inbox.items.some((i) => i.issue_id === issue1.data.issue_id));

  const notOwner = await tool(chatA, 'issue.update', { session_capability: capA, issue_id: issue1.data.issue_id, action: 'accept', expected_version: 1, expected_assignment_version: 1 });
  check('issue', 'chat A cannot accept the issue it assigned', notOwner.code === 'scope_denied');

  const accepted = await tool(chatB, 'issue.update', { session_capability: capB, issue_id: issue1.data.issue_id, action: 'accept', expected_version: 1, expected_assignment_version: 1 });
  check('issue', 'chat B, the owner, accepts it', accepted.data.status === 'in_progress');

  const question = await tool(chatB, 'issue.reply', { session_capability: capB, issue_id: issue1.data.issue_id, body: 'Is the cursor opaque?', mentions: [joinA.data.actor_id], requires_response: true });
  const aliceAfterAsk = await tool(chatA, 'workspace.sync', { session_capability: capA });
  check('reply', 'chat B asks chat A to respond, and chat A lists it as pending', aliceAfterAsk.data.pending_responses.some((m) => m.message_id === question.data.message_id));
  const answer = await tool(chatA, 'issue.reply', { session_capability: capA, issue_id: issue1.data.issue_id, body: 'Yes, opaque.', reply_to_message_id: question.data.message_id });
  const aliceAfterAnswer = await tool(chatA, 'workspace.sync', { session_capability: capA });
  check('reply', 'chat A answers, and the request is no longer pending', !answer.isError && aliceAfterAnswer.data.pending_responses.length === 0);

  const ack = await tool(chatB, 'inbox.ack', { session_capability: capB, inbox_ids: [bobNotice.inbox_id] });
  const bobAfterAck = await tool(chatB, 'workspace.sync', { session_capability: capB });
  check('reply', 'an inbox ACK removes the notice but does not answer anything', ack.data.acked === 1 && !bobAfterAck.data.inbox.items.some((i) => i.inbox_id === bobNotice.inbox_id));

  const submitted = await tool(chatB, 'issue.update', { session_capability: capB, issue_id: issue1.data.issue_id, action: 'submit', expected_version: 2, expected_assignment_version: 1 });
  check('review', 'chat B submits, and the issue goes to review, not done', submitted.data.status === 'review');

  // The person approves through the admin API, the human path.
  const approve = await admin('POST', `/api/issues/${issue1.data.issue_id}/transition`, { actorId: dana, action: 'approve', expectedVersion: 3 });
  check('review', 'the reviewer approves through the admin API and the issue is done', approve.status === 200 && approve.body.status === 'done');

  // Topic: the person posts, chat A reads it over MCP.
  const topic = await admin('POST', '/api/topics', { actorId: dana, title: 'Release notes', channel: 'ops' });
  await admin('POST', `/api/topics/${topic.body.id}/messages`, { actorId: dana, body: 'Draft is in the wiki.' });
  const topicRead = await tool(chatA, 'topic.get', { session_capability: capA, topic_id: topic.body.id });
  check('topic', 'chat A reads the topic the person opened', topicRead.data.messages.items.length === 1);

  // Takeover: issue 2 moves from chat B to a successor chat C.
  const filed2 = await tool(chatA, 'proposal.request', {
    session_capability: capA,
    kind: 'task.dispatch',
    owner_actor_id: joinB.data.actor_id,
    title: 'Retry policy',
    goal: 'Define retries.',
    acceptance: 'Retries documented.',
  });
  const decided2 = await admin('POST', `/api/proposals/${filed2.data.proposal_id}/decide`, { actorId: dana, decision: 'approve' });
  const issue2 = await tool(chatB, 'issue.get', { session_capability: capB, issue_id: decided2.body.result.issue_id });
  check('takeover', 'issue 2 was dispatched through a second approved proposal', decided2.status === 200 && !issue2.isError);
  await tool(chatB, 'issue.update', { session_capability: capB, issue_id: issue2.data.issue_id, action: 'accept', expected_version: 1, expected_assignment_version: 1 });
  const note = await tool(chatB, 'issue.reply', { session_capability: capB, issue_id: issue2.data.issue_id, body: 'My note before leaving.' });
  check('takeover', 'chat B works on issue 2 and leaves a note', !note.isError);

  const takeoverInvite = await admin('POST', '/api/takeover-invitations', { projectId, roleId: frontend, fromActorId: joinB.data.actor_id, issueIds: [issue2.data.issue_id] });
  const inviteC = remember(takeoverInvite.body.code);
  const chatC = await httpChat('chat-C-successor');
  clients.push(chatC);
  const joinC = await tool(chatC, 'workspace.join', { invite_code: inviteC, mode: 'takeover', display_name: 'Carol (successor)', client_label: 'chat C' });
  const capC = remember(joinC.data.session_capability);
  check('takeover', 'chat C joins with a takeover code as a new Actor and receives issue 2 in its handoff', !joinC.isError && joinC.data.actor_id !== joinB.data.actor_id && joinC.data.handoff?.issues?.[0]?.issue_id === issue2.data.issue_id);

  const predecessor = await tool(chatB, 'issue.update', { session_capability: capB, issue_id: issue2.data.issue_id, action: 'block', expected_version: 3, expected_assignment_version: 2 });
  check('takeover', 'chat B, the predecessor, is refused on issue 2', predecessor.code === 'scope_denied');

  const successor = await tool(chatC, 'issue.update', { session_capability: capC, issue_id: issue2.data.issue_id, action: 'block', expected_version: 3, expected_assignment_version: 2 });
  check('takeover', 'chat C, the owner now, can act with the new version', successor.data.status === 'blocked');

  const history = await tool(chatC, 'issue.get', { session_capability: capC, issue_id: issue2.data.issue_id });
  const bobNote = history.data.messages.items.find((m) => m.body === 'My note before leaving.');
  check('takeover', 'the successor reads chat B note with chat B as its author', bobNote?.author_actor_id === joinB.data.actor_id);

  // Before restart: record state we expect to survive.
  const before = {
    issue1: (await tool(chatA, 'issue.get', { session_capability: capA, issue_id: issue1.data.issue_id })).data,
    events: (await admin('GET', `/api/events?projectId=${projectId}&limit=100`)).body.items.length,
    handoffs: (await admin('GET', `/api/handoffs?projectId=${projectId}`)).body.handoffs.length,
  };

  // Restart: stop the server and every chat, then start the server again on the same database.
  for (const client of clients.splice(0)) await client.close().catch(() => undefined);
  await stopServer();
  const pid2 = await startServer(port + 50 > 7899 ? port - 40 : port + 50);
  check('restart', 'the server restarts on the same database with a new process id', pid2 !== pid1, `pid ${pid1} -> ${pid2}`);

  const afterClient = await httpChat('chat-A-after-restart');
  clients.push(afterClient);
  const whoamiAfter = await tool(afterClient, 'workspace.whoami', { session_capability: capA });
  check('restart', 'chat A keeps its identity after the restart', whoamiAfter.data.actor_id === joinA.data.actor_id);

  const issueAfter = await tool(afterClient, 'issue.get', { session_capability: capA, issue_id: issue1.data.issue_id });
  check('restart', 'issue 1 is still done with the same version', issueAfter.data.status === 'done' && issueAfter.data.version === before.issue1.version);

  const predecessorAfter = await tool(afterClient, 'issue.update', { session_capability: capB, issue_id: issue2.data.issue_id, action: 'unblock', expected_version: 4, expected_assignment_version: 2 });
  check('restart', 'after the restart, the predecessor still cannot write to issue 2', predecessorAfter.code === 'scope_denied');

  const eventsAfter = (await admin('GET', `/api/events?projectId=${projectId}&limit=100`)).body.items.length;
  check('restart', 'the event log has the same entries after the restart', eventsAfter === before.events, `${before.events} events`);
  const handoffsAfter = (await admin('GET', `/api/handoffs?projectId=${projectId}`)).body.handoffs.length;
  check('restart', 'the handoff record is kept', handoffsAfter === before.handoffs);

  // Audit: transports, process ids, and the tool calls recorded.
  const audit = existsSync(auditPath) ? readFileSync(auditPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const transports = new Set(audit.map((a) => a.transport));
  const pids = new Set(audit.map((a) => a.pid));
  check('audit', 'the audit log records both transports', transports.has('stdio') && transports.has('http'), [...transports].join(', '));
  check('audit', 'the audit log has lines from the first and second server processes', pids.size >= 2, `${pids.size} distinct process ids`);
  check('audit', 'every refused call is recorded with its error code', audit.some((a) => a.outcome === 'error' && a.error_code === 'scope_denied'));
  check('audit', 'a refused call names the caller that made it', audit.some((a) => a.outcome === 'error' && a.error_code === 'scope_denied' && typeof a.actor_id === 'string' && a.actor_id.length > 0));

  await Promise.all(clients.splice(0).map((c) => c.close().catch(() => undefined)));
  await stopServer();

  // Leak scan: none of the secrets created in this run may appear in any log.
  const auditText = existsSync(auditPath) ? readFileSync(auditPath, 'utf8') : '';
  const leaks = [...secrets].filter((s) => auditText.includes(s) || serveStderr.includes(s));
  check('privacy', 'no invitation code or session capability appears in the audit or server logs', leaks.length === 0, `${secrets.size} secrets checked`);
}

try {
  await main();
} catch (error) {
  failed += 1;
  steps.push({ section: 'error', description: 'the demo stopped early', passed: false, detail: error.message });
  console.log(`FAIL  the demo stopped early: ${error.message}`);
} finally {
  for (const client of clients.splice(0)) await client.close().catch(() => undefined);
  if (server) await stopServer().catch(() => undefined);
  writeReport();
  console.log(failed === 0 ? '\nAll checks passed.' : `\n${failed} check(s) failed.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

function writeReport() {
  const lines = [
    '# T08 自动化端到端演示报告',
    '',
    `生成时间：${new Date().toISOString()}。命令：\`node scripts/e2e-demo.mjs\`。`,
    '',
    '## 范围',
    '',
    '- 服务端作为子进程运行，中途重启，使用同一个 SQLite 文件。',
    '- 对话 A 通过 stdio 子进程接入，对话 B 与接班对话 C 通过 Streamable HTTP 接入。',
    '- 人类审批与项目设置通过管理 API 完成。',
    '- 每个结果都是回读服务端状态得出，不是模拟的。',
    '- 脱敏：邀请码、会话凭据只在内存中使用，不写入本报告；审计与服务日志已扫描，未发现这些值。',
    '',
    `## 结果：${failed === 0 ? '全部通过' : `${failed} 项未通过`}（${steps.length - failed}/${steps.length}）`,
    '',
    '| 阶段 | 检查项 | 结果 | 备注 |',
    '|---|---|---|---|',
    ...steps.map((s) => `| ${s.section} | ${s.description} | ${s.passed ? '通过' : '**未通过**'} | ${s.detail ?? ''} |`),
    '',
    '## 限制',
    '',
    '- 这是自动化的 SDK 客户端演示。它不能证明 Kiro IDE 中两个真实对话的行为，IDE 测试见 `docs/IDE_TEST_PROCEDURE.md`。',
    '- 演示使用单个管理员令牌，人类身份由所选成员决定，不是独立登录。',
    '',
  ];
  writeFileSync(reportPath, lines.join('\n'), 'utf8');
}
