import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { IdentityService } from '../src/identity/identity-service.js';
import { startHttpHost, type RunningHttpHost } from '../src/mcp/http-host.js';
import { createServices } from '../src/services.js';
import { findStaticFile } from '../src/web/static.js';
import { ackInbox, syncActor } from '../src/work/inbox.js';
import { createTestWorkspace, type TestWorkspace } from './helpers/workspace.js';

const ADMIN_TOKEN = 'admin-test-token-0123456789abcdef';

interface Api {
  status: number;
  body: Record<string, unknown>;
}

describe('T07 human admin API', () => {
  let ws: TestWorkspace;
  let host: RunningHttpHost;
  let staticDir: string;
  let services: ReturnType<typeof createServices>;
  let projectId: string;
  let backendRole: string;
  let frontendRole: string;
  let humanRole: string;
  let agentA: string;
  let agentB: string;
  let human: string;
  let outsider: string;

  async function api(method: string, path: string, options: { body?: unknown; token?: string | null; raw?: string; contentType?: string } = {}): Promise<Api> {
    const headers: Record<string, string> = {};
    if (options.token !== null) headers['authorization'] = `Bearer ${options.token ?? ADMIN_TOKEN}`;
    if (options.body !== undefined || options.raw !== undefined) headers['content-type'] = options.contentType ?? 'application/json';
    const response = await fetch(`${host.baseUrl}${path}`, {
      method,
      headers,
      body: options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  function agent(identity: IdentityService, roleId: string, name: string): string {
    return identity.join({ inviteCode: identity.createInvitation({ projectId, roleId }).code, displayName: name }).actorId;
  }

  before(async () => {
    ws = createTestWorkspace();
    projectId = ws.projectId;
    backendRole = ws.backendRoleId;
    frontendRole = ws.frontendRoleId;
    humanRole = ws.admin.createRole(projectId, 'Human reviewer', 'A person who reviews and decides in the Web UI.');
    staticDir = mkdtempSync(join(tmpdir(), 'patchgeist-ui-'));
    mkdirSync(join(staticDir, 'assets'));
    writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>Patchgeist</title>');
    writeFileSync(join(staticDir, 'assets', 'app.js'), 'console.log("ui")');
    host = await startHttpHost({ db: ws.db, adminToken: ADMIN_TOKEN, staticDir });
    services = createServices(ws.db);
    agentA = agent(ws.admin, backendRole, 'Alice');
    agentB = agent(ws.admin, frontendRole, 'Bob');
    human = ws.admin.createHumanActor({ projectId, roleId: humanRole, displayName: 'Dana' });
    const other = ws.admin.createProject('Other');
    const otherRole = ws.admin.createRole(other, 'Other role', 'x');
    outsider = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: other, roleId: otherRole }).code, displayName: 'Outsider' }).actorId;
  });

  after(async () => {
    await host.close();
    ws.close();
    rmSync(staticDir, { recursive: true, force: true });
  });

  it('refuses /api without the admin token, and with the wrong one', async () => {
    assert.equal((await api('GET', '/api/projects', { token: null })).status, 401);
    assert.equal((await api('GET', '/api/projects', { token: 'wrong-token-value-000000000000' })).status, 401);
    const ok = await api('GET', '/api/projects');
    assert.equal(ok.status, 200);
  });

  it('answers 503 and stays closed when no admin token is configured', async () => {
    const closed = await startHttpHost({ db: ws.db });
    try {
      const response = await fetch(`${closed.baseUrl}/api/projects`, { headers: { authorization: `Bearer ${ADMIN_TOKEN}` } });
      assert.equal(response.status, 503);
    } finally {
      await closed.close();
    }
  });

  it('refuses a non-loopback Host header on /api as well', async () => {
    const port = Number(new URL(host.baseUrl).port);
    const status = await new Promise<number>((done, fail) => {
      const req = httpRequest({ host: '127.0.0.1', port, path: '/api/projects', headers: { host: 'evil.example', authorization: `Bearer ${ADMIN_TOKEN}` } }, (res) => {
        res.resume();
        done(res.statusCode ?? 0);
      });
      req.on('error', fail);
      req.end();
    });
    assert.equal(status, 403);
  });

  it('shows the project overview with roles, members (including humans), topics and issues', async () => {
    const overview = await api('GET', `/api/projects/${projectId}/overview`);
    assert.equal(overview.status, 200);
    const roles = overview.body['roles'] as { name: string }[];
    assert.ok(roles.some((r) => r.name === 'Backend') && roles.some((r) => r.name === 'Human reviewer'));
    const members = overview.body['members'] as { actorId: string; kind: string }[];
    assert.ok(members.some((m) => m.actorId === human && m.kind === 'human'), 'humans appear in the overview');
    assert.ok(members.some((m) => m.actorId === agentA && m.kind === 'agent'));
  });

  it('creates roles, invitations and takeover invitations, and never returns a stored secret', async () => {
    const role = await api('POST', '/api/roles', { body: { projectId, name: 'QA', profile: 'Checks acceptance criteria.' } });
    assert.equal(role.status, 201);
    const invite = await api('POST', '/api/invitations', { body: { projectId, roleId: role.body['id'], ttlMinutes: 30 } });
    assert.equal(invite.status, 201);
    const code = invite.body['code'] as string;
    assert.match(code, /^pgi_/);
    const joined = ws.admin.join({ inviteCode: code, displayName: 'QA-1' });
    assert.ok(joined.actorId);
    assert.equal((await api('POST', '/api/invitations', { body: { projectId, roleId: 'no-such-role' } })).status, 404);
    const again = await api('GET', `/api/projects/${projectId}/overview`);
    assert.equal(JSON.stringify(again.body).includes(code), false, 'the invite code is not shown again');
  });

  it('lets a human approve an issue in review, and refuses a stale version with 409', async () => {
    const issue = services.issues.createDispatchedIssue({ actorId: agentA, ownerActorId: agentB, reviewerActorId: human, title: 'Human review', goal: 'g', acceptance: 'a' });
    services.issues.transition({ actorId: agentB, issueId: issue.id, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 });
    services.issues.transition({ actorId: agentB, issueId: issue.id, action: 'submit', expectedVersion: 2, expectedAssignmentVersion: 1 });

    const stale = await api('POST', `/api/issues/${issue.id}/transition`, { body: { actorId: human, action: 'approve', expectedVersion: 1 } });
    assert.equal(stale.status, 409);
    assert.equal((stale.body['error'] as { code: string }).code, 'version_conflict');

    const approved = await api('POST', `/api/issues/${issue.id}/transition`, { body: { actorId: human, action: 'approve', expectedVersion: 3 } });
    assert.equal(approved.status, 200);
    assert.equal(approved.body['status'], 'done');
  });

  it('refuses a human action the human is not entitled to, with 403', async () => {
    const issue = services.issues.createDispatchedIssue({ actorId: agentA, ownerActorId: agentB, title: 'Owner only', goal: 'g', acceptance: 'a' });
    const denied = await api('POST', `/api/issues/${issue.id}/transition`, {
      body: { actorId: human, action: 'accept', expectedVersion: 1, expectedAssignmentVersion: 1 },
    });
    assert.equal(denied.status, 403);
    assert.equal((denied.body['error'] as { code: string }).code, 'scope_denied');
  });

  it('shows an issue and its thread to a project member, and hides it from an outsider', async () => {
    const issue = services.issues.createDispatchedIssue({ actorId: agentA, ownerActorId: agentB, title: 'Visible', goal: 'g', acceptance: 'a' });
    services.messages.postMessage({ actorId: agentB, issueId: issue.id, body: 'Started' });
    const visible = await api('GET', `/api/issues/${issue.id}?actorId=${human}`);
    assert.equal(visible.status, 200);
    assert.equal((visible.body['messages'] as { items: unknown[] }).items.length, 1);
    const hidden = await api('GET', `/api/issues/${issue.id}?actorId=${outsider}`);
    assert.equal(hidden.status, 404);
  });

  it('reads an Actor inbox without acknowledging it', async () => {
    const issue = services.issues.createDispatchedIssue({ actorId: agentA, ownerActorId: agentB, title: 'Inbox peek', goal: 'g', acceptance: 'a' });
    const first = await api('GET', `/api/actors/${agentB}/inbox?limit=100`);
    assert.equal(first.status, 200);
    const items = (first.body['inbox'] as { items: { issueId: string; id: number; ackedAt: string | null }[] }).items;
    const notice = items.find((i) => i.issueId === issue.id);
    assert.ok(notice);
    assert.equal(notice.ackedAt, null);
    const second = await api('GET', `/api/actors/${agentB}/inbox?limit=100`);
    assert.ok((second.body['inbox'] as { items: { id: number }[] }).items.some((i) => i.id === notice.id), 'still unacknowledged after a read');
    ackInbox(ws.db, agentB, [notice.id]);
  });

  it('pages the event log by cursor', async () => {
    const first = await api('GET', `/api/events?projectId=${projectId}&limit=3`);
    assert.equal(first.status, 200);
    const items = first.body['items'] as { id: number; type: string }[];
    assert.equal(items.length, 3);
    const next = await api('GET', `/api/events?projectId=${projectId}&limit=3&cursor=${first.body['nextCursor']}`);
    assert.ok((next.body['items'] as { id: number }[])[0]!.id > items[2]!.id);
  });

  it('issues a takeover invitation for chosen issues, and the takeover appears in the handoff list', async () => {
    const issue = services.issues.createDispatchedIssue({ actorId: agentA, ownerActorId: agentB, title: 'Handoff through API', goal: 'g', acceptance: 'a' });
    const invite = await api('POST', '/api/takeover-invitations', {
      body: { projectId, roleId: backendRole, fromActorId: agentB, issueIds: [issue.id] },
    });
    assert.equal(invite.status, 201);
    const successor = ws.admin.join({ inviteCode: invite.body['code'] as string, mode: 'takeover', displayName: 'Successor' }).actorId;
    assert.equal(services.issues.getIssue({ actorId: successor, issueId: issue.id }).ownerActorId, successor);

    const handoffs = await api('GET', `/api/handoffs?projectId=${projectId}`);
    const entries = handoffs.body['handoffs'] as { issueId: string; toActorId: string; fromActorId: string; newAssignmentVersion: number }[];
    assert.ok(entries.some((h) => h.issueId === issue.id && h.toActorId === successor && h.fromActorId === agentB && h.newAssignmentVersion === 2));
  });

  it('rejects malformed input with 400 or 415 and never reaches the services', async () => {
    assert.equal((await api('POST', '/api/projects', { raw: 'name=x', contentType: 'text/plain' })).status, 415);
    assert.equal((await api('POST', '/api/projects', { raw: '{not json' })).status, 400);
    assert.equal((await api('POST', '/api/projects', { raw: '[1,2]' })).status, 400);
    assert.equal((await api('POST', '/api/projects', { body: { name: '' } })).status, 400);
    assert.equal((await api('POST', '/api/invitations', { body: { projectId, roleId: backendRole, ttlMinutes: 0 } })).status, 400);
    assert.equal((await api('POST', '/api/invitations', { body: { projectId, roleId: backendRole, ttlMinutes: 99999999 } })).status, 400);
    assert.equal((await api('POST', `/api/issues/x/transition`, { body: { actorId: human, action: 'delete', expectedVersion: 1 } })).status, 400);
    assert.equal((await api('GET', '/api/issues')).status, 400, 'listing needs a project');
    assert.equal((await api('GET', '/api/nothing-here')).status, 404);
  });

  it('serves the built UI and falls back to index.html for client routes', async () => {
    const root = await fetch(`${host.baseUrl}/`);
    assert.equal(root.status, 200);
    assert.match(root.headers.get('content-type') ?? '', /text\/html/);
    assert.match(await root.text(), /Patchgeist/);
    const asset = await fetch(`${host.baseUrl}/assets/app.js`);
    assert.match(asset.headers.get('content-type') ?? '', /javascript/);
    const route = await fetch(`${host.baseUrl}/issues/123`);
    assert.match(await route.text(), /Patchgeist/);
  });
});

describe('T07 topics through the admin API', () => {
  let ws: TestWorkspace;
  let host: RunningHttpHost;
  let projectId: string;
  let person: string;
  let agent: string;

  async function api(method: string, path: string, body?: unknown): Promise<Api> {
    const response = await fetch(`${host.baseUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${ADMIN_TOKEN}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  before(async () => {
    ws = createTestWorkspace();
    projectId = ws.projectId;
    host = await startHttpHost({ db: ws.db, adminToken: ADMIN_TOKEN });
    person = ws.admin.createHumanActor({ projectId, roleId: ws.admin.createRole(projectId, 'Ops', 'Operations.'), displayName: 'Ops person' });
    agent = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId, roleId: ws.backendRoleId }).code, displayName: 'Agent' }).actorId;
  });

  after(async () => {
    await host.close();
    ws.close();
  });

  it('opens a topic as a person, posts with a mention and a response request, and reads the thread', async () => {
    const created = await api('POST', '/api/topics', { actorId: person, title: 'Deploy window', channel: 'ops' });
    assert.equal(created.status, 201);
    const topicId = created.body['id'] as string;
    assert.equal(created.body['channel'], 'ops');

    const posted = await api('POST', `/api/topics/${topicId}/messages`, { actorId: person, body: 'Can we ship on Friday?', mentions: [agent], requiresResponse: true });
    assert.equal(posted.status, 201);
    assert.equal(posted.body['requiresResponse'], true);

    const thread = await api('GET', `/api/topics/${topicId}?actorId=${person}`);
    assert.equal((thread.body['topic'] as { title: string }).title, 'Deploy window');
    assert.equal((thread.body['messages'] as { items: unknown[] }).items.length, 1);

    const agentInbox = await api('GET', `/api/actors/${agent}/inbox?limit=100`);
    const pending = agentInbox.body['pendingResponses'] as { body: string }[];
    assert.ok(pending.some((m) => m.body === 'Can we ship on Friday?'), 'the mentioned agent is asked to respond');
  });

  it('refuses a topic post from a member of another project, and a topic with no title', async () => {
    const other = ws.admin.createProject('Elsewhere');
    const outsider = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: other, roleId: ws.admin.createRole(other, 'x', 'x') }).code, displayName: 'Out' }).actorId;
    const topic = await api('POST', '/api/topics', { actorId: person, title: 'Private' });
    const topicId = topic.body['id'] as string;
    assert.equal((await api('POST', `/api/topics/${topicId}/messages`, { actorId: outsider, body: 'hi' })).status, 404);
    assert.equal((await api('GET', `/api/topics/${topicId}?actorId=${outsider}`)).status, 404);
    assert.equal((await api('POST', '/api/topics', { actorId: person, title: '' })).status, 400);
  });
});

describe('T07 static file lookup stays inside the UI directory', () => {
  it('never returns a file outside the root, even with traversal segments', () => {
    const base = mkdtempSync(join(tmpdir(), 'patchgeist-static-'));
    const root = join(base, 'ui');
    mkdirSync(root);
    writeFileSync(join(root, 'index.html'), 'ui');
    writeFileSync(join(base, 'secret.txt'), 'top secret');
    try {
      assert.equal(findStaticFile(root, '/../secret.txt'), undefined);
      assert.equal(findStaticFile(root, '/%2e%2e/secret.txt'), undefined);
      assert.equal(findStaticFile(root, '/..%2fsecret.txt'), undefined);
      assert.equal(findStaticFile(root, '/%E0%A4%A'), undefined, 'a malformed escape is refused');
      assert.equal(findStaticFile(root, '/index.html')?.body.toString(), 'ui');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('T07 events: latest-first option for the home feed', () => {
  it('returns the newest events first, without a cursor, and never more than asked', async () => {
    const ws = createTestWorkspace();
    const host = await startHttpHost({ db: ws.db, adminToken: ADMIN_TOKEN });
    try {
      const projectId = ws.projectId;
      const role = ws.backendRoleId;
      for (let i = 0; i < 6; i += 1) ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId, roleId: role }).code, displayName: `Member ${i}` });
      const response = await fetch(`${host.baseUrl}/api/events?projectId=${projectId}&latest=3`, { headers: { authorization: `Bearer ${ADMIN_TOKEN}` } });
      assert.equal(response.status, 200);
      const body = (await response.json()) as { items: { id: number }[]; nextCursor: string | null };
      assert.equal(body.items.length, 3);
      assert.equal(body.nextCursor, null);
      const ids = body.items.map((e) => e.id);
      assert.deepEqual(ids, [...ids].sort((a, b) => b - a), 'newest first');
      const newest = (ws.db.prepare('SELECT MAX(id) AS id FROM events WHERE project_id = ?').get(projectId) as { id: number }).id;
      assert.equal(ids[0], newest);
    } finally {
      await host.close();
      ws.close();
    }
  });
});
