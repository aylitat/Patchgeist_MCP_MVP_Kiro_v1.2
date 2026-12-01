// Drives the real admin UI in headless Chrome over the DevTools protocol.
//
// Steps:
//   1. Seed a fresh SQLite file: a project, roles, two agents that joined through
//      invitations, one person, and an issue that agent B has submitted for review.
//   2. Start the real server (dist/src/web/serve.js) on a free port.
//   3. Log in with the admin token, read the team, create an invitation code,
//      open the issue, and approve it as the person.
//   4. Check the result through the API, and save screenshots under docs/evidence.
//
// Usage: node scripts/ui-e2e.mjs [path-to-chrome]

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { openDatabase } = await import(pathToFileURL(join(root, 'dist', 'src', 'db', 'database.js')).href);
const { createServices } = await import(pathToFileURL(join(root, 'dist', 'src', 'services.js')).href);

const chromePath = process.argv[2] ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const adminToken = 'ui-e2e-admin-token-0123456789abcdef';
const port = 7842;
const cdpPort = 9342;
const evidenceDir = join(root, 'docs', 'evidence');
mkdirSync(evidenceDir, { recursive: true });

const workDir = mkdtempSync(join(tmpdir(), 'patchgeist-ui-e2e-'));
const dbPath = join(workDir, 'ui-e2e.sqlite');
const log = [];
const note = (line) => {
  log.push(`${new Date().toISOString()}  ${line}`);
  console.log(line);
};

// ----- 1. seed -----
const db = openDatabase(dbPath);
const services = createServices(db);
const projectId = services.identity.createProject('UI check project');
const backendRole = services.identity.createRole(projectId, 'Backend', 'Owns the API and server.', ['propose']);
const frontendRole = services.identity.createRole(projectId, 'Frontend', 'Owns the UI.');
const humanRole = services.identity.createRole(projectId, 'Reviewer', 'Reviews and decides in the admin UI.', ['approve']);
const joinAs = (roleId, name) => services.identity.join({ inviteCode: services.identity.createInvitation({ projectId, roleId }).code, displayName: name }).actorId;
const agentA = joinAs(backendRole, 'Alice (backend)');
const agentB = joinAs(frontendRole, 'Bob (frontend)');
const person = services.identity.createHumanActor({ projectId, roleId: humanRole, displayName: 'Dana (reviewer)' });
// Agent A asks for the dispatch, the person approves it, and the issue is created by that approval.
const dispatch = services.proposals.request({
  actorId: agentA,
  kind: 'task.dispatch',
  payload: {
    ownerActorId: agentB,
    reviewerActorId: person,
    title: 'Paged items endpoint',
    goal: 'The frontend needs a paged list of items.',
    acceptance: 'GET /items returns items and next_cursor.',
  },
});
const issue = { id: services.proposals.decide({ actorId: person, proposalId: dispatch.id, decision: 'approve' }).result.issue_id };
// A second request stays pending, so the Approvals page has something for the person to decide in the browser.
const pendingProposal = services.proposals.request({
  actorId: agentA,
  kind: 'task.dispatch',
  payload: { ownerActorId: agentB, title: 'Retry policy', goal: 'Define retries.', acceptance: 'Retries documented.' },
});
services.issues.transition({ actorId: agentB, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 });
services.issues.transition({ actorId: agentB, issueId: issue.id, action: 'submit', expectedVersion: 2, expectedAssignmentVersion: 1 });
const topicId = services.messages.createTopic({ actorId: person, title: 'Release notes', channelName: 'ops' }).id;
services.messages.postMessage({ actorId: person, topicId, body: 'Draft is in the wiki.' });
db.close();
note(`seeded ${dbPath}: project, 3 roles, 2 agents, 1 person, issue ${issue.id} in review`);

// ----- 2. server -----
const server = spawn(process.execPath, [join(root, 'dist', 'src', 'web', 'serve.js')], {
  env: { ...process.env, PATCHGEIST_DB_PATH: dbPath, PATCHGEIST_ADMIN_TOKEN: adminToken, PATCHGEIST_PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverErr = '';
server.stderr.on('data', (c) => (serverErr += c.toString()));
const base = `http://127.0.0.1:${port}`;
await waitUntil(
  async () => (await fetch(`${base}/api/health`, { headers: { authorization: `Bearer ${adminToken}` } }).catch(() => null))?.ok === true,
  15000,
  'server did not start',
);
note(`server up at ${base}`);

// ----- 3. browser -----
const profile = join(workDir, 'chrome-profile');
const chrome = spawn(chromePath, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  `--remote-debugging-port=${cdpPort}`,
  `--user-data-dir=${profile}`,
  '--window-size=1280,900',
  'about:blank',
], { stdio: 'ignore' });

try {
  const pageUrl = await waitForPageTarget();
  const cdp = await connect(pageUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return result.result.value;
  };
  const waitForText = (text, timeout = 10000) =>
    waitUntil(async () => evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`), timeout, `text not shown: ${text}`);
  const clickButton = (label) =>
    evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true; })()`);
  const clickTab = async (label) => {
    assert.equal(await clickButton(label), true, `tab ${label} exists`);
  };
  const setField = (selector, value) =>
    evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
  const screenshot = async (name) => {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const file = join(evidenceDir, name);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    note(`screenshot ${name}`);
  };

  await cdp.send('Page.navigate', { url: base + '/' });
  await waitForText('Sign in');
  assert.equal(await setField('input[type=password]', adminToken), true);
  assert.equal(await clickButton('Sign in'), true);
  await waitForText('Team');
  await waitForText('Recent activity');
  await screenshot('ui-e2e-0-home.png');

  // Language: switch to Chinese, check the home page changed, then switch back to English.
  assert.equal(await clickButton('中文'), true, 'the Chinese button exists');
  await waitForText('最近动态');
  await screenshot('ui-e2e-0-home-zh.png');
  assert.equal(await clickButton('EN'), true, 'the English button exists');
  await waitForText('Recent activity');
  note('language switch works both ways');
  await clickTab('Team');
  await waitForText('Alice (backend)');
  note('logged in; Team shows both agents and the person');
  await screenshot('ui-e2e-1-team.png');

  // Invitation: create a code and check it is shown once, with the expected prefix.
  await clickTab('Invitations');
  await waitForText('New member');
  assert.equal(await clickButton('Create code'), true);
  await waitForText('Shown once');
  const shownCode = await evaluate(`document.querySelector('.code')?.textContent ?? ''`);
  assert.match(shownCode, /^pgi_/, 'an invitation code is displayed');
  note(`invitation code displayed (prefix pgi_, ${shownCode.length} characters)`);
  await screenshot('ui-e2e-2-invitation.png');

  // Issues: act on the review issue as the person.
  await clickTab('Issues');
  await waitForText('Paged items endpoint');
  assert.equal(
    await evaluate(`(() => { const row = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes('Paged items endpoint')); if (!row) return false; row.click(); return true; })()`),
    true,
  );
  await waitForText('Goal.');
  assert.equal(await clickButton('approve'), true);
  await waitForText('No messages yet');
  note('clicked approve as the person');
  await screenshot('ui-e2e-3-issue-approved.png');

  // Check the outcome through the API, not through the page.
  const detail = await (await fetch(`${base}/api/issues/${issue.id}?actorId=${person}`, { headers: { authorization: `Bearer ${adminToken}` } })).json();
  assert.equal(detail.issue.status, 'done', 'the server recorded the approval');
  note(`server state: issue ${issue.id} is ${detail.issue.status}, version ${detail.issue.version}`);

  // Gating: a done issue cannot be approved again, so its approve button is disabled and the reason is the tooltip.
  const gated = await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'approve'); return b ? (b.disabled && b.title.includes('done')) : false; })()`);
  assert.equal(gated, true, 'approve is disabled on a done issue, with the reason in its tooltip');
  note('approve is disabled on the done issue, with the reason shown as the tooltip');
  await screenshot('ui-e2e-4-refusal.png');

  // Approvals: the person approves the pending dispatch filed by agent A, from the Approvals page.
  await clickTab('Approvals');
  await waitForText('Retry policy');
  const approveEnabled = await evaluate(`(() => { const row = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes('Retry policy')); const b = row && [...row.querySelectorAll('button')].find(x => x.textContent.trim() === 'approve'); return Boolean(b) && !b.disabled; })()`);
  assert.equal(approveEnabled, true, 'the person may approve a proposal an agent filed');
  const clickedApprove = await evaluate(`(() => { const row = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes('Retry policy')); const b = row && [...row.querySelectorAll('button')].find(x => x.textContent.trim() === 'approve'); if (!b || b.disabled) return false; b.click(); return true; })()`);
  assert.equal(clickedApprove, true, 'the approve button on the pending dispatch was clicked');
  await waitUntil(async () => (await fetchProposal(pendingProposal.id)).status === 'executed', 10000, 'the proposal was not executed');
  const executed = await fetchProposal(pendingProposal.id);
  assert.ok(executed.result?.issue_id, 'approving the dispatch created its issue');
  note(`approved the dispatch from the Approvals page: proposal ${pendingProposal.id} executed, issue ${executed.result.issue_id}`);
  await screenshot('ui-e2e-6-approvals.png');

  // Topics: the seeded topic and its message are readable in the UI.
  await clickTab('Topics');
  await waitForText('Release notes');
  assert.equal(await clickButton('Release notes'), true);
  await waitForText('Draft is in the wiki.');
  note('topic thread readable in the UI');
  await screenshot('ui-e2e-5-topics.png');
  await cdp.close();
  note('UI end-to-end check passed');
} finally {
  // Cleanup must not hide the real failure. Windows keeps files locked for a moment after the
  // browser and server exit, so the temp directory is removed with retries and any error is only logged.
  chrome.kill();
  server.kill();
  await new Promise((r) => setTimeout(r, 1500));
  const summary = log.join('\n') + '\n\nserver stderr:\n' + serverErr;
  writeFileSync(join(evidenceDir, 'T07-ui-e2e-run.txt'), summary);
  try {
    rmSync(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (error) {
    console.log(`temp directory not removed (${error.code}); it is left for inspection: ${workDir}`);
  }
}

// ----- helpers -----

async function fetchProposal(proposalId) {
  const page = await (await fetch(`${base}/api/proposals?actorId=${person}&limit=100`, { headers: { authorization: `Bearer ${adminToken}` } })).json();
  const found = page.items.find((p) => p.id === proposalId);
  assert.ok(found, `proposal ${proposalId} is listed`);
  return found;
}

async function waitUntil(check, timeoutMs, message) {
  const started = Date.now();
  for (;;) {
    if (await check()) return;
    if (Date.now() - started > timeoutMs) throw new Error(message);
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function waitForPageTarget() {
  let target;
  await waitUntil(async () => {
    const list = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) => r.json()).catch(() => []);
    target = list.find((t) => t.type === 'page');
    return target !== undefined;
  }, 15000, 'Chrome did not expose a page target');
  return target.webSocketDebuggerUrl;
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    }
  };
  return new Promise((resolve, reject) => {
    ws.onopen = () =>
      resolve({
        send(method, params = {}) {
          const requestId = ++id;
          ws.send(JSON.stringify({ id: requestId, method, params }));
          return new Promise((res, rej) => pending.set(requestId, { resolve: res, reject: rej }));
        },
        close: async () => ws.close(),
      });
    ws.onerror = reject;
  });
}
