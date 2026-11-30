import { createHash, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { clampLimit, parseCursor, toPage } from '../db/pagination.js';
import { DomainError, type ErrorCode } from '../identity/errors.js';
import type { Permission } from '../identity/identity-service.js';
import type { ProposalRecord } from '../work/proposal-service.js';
import type { Services } from '../services.js';
import { syncActor } from '../work/inbox.js';
import type { IssueAction, IssueRecord, IssueView } from '../work/issue-service.js';
import type { MessageRecord, TopicRecord } from '../work/message-service.js';

const MAX_BODY_BYTES = 64 * 1024;
const ISSUE_ACTIONS: readonly IssueAction[] = ['accept', 'block', 'unblock', 'submit', 'approve', 'reject', 'cancel'];

const STATUS_BY_CODE: Partial<Record<ErrorCode, number>> = {
  unauthorized: 401,
  session_required: 401,
  session_expired: 401,
  scope_denied: 403,
  actor_disabled: 403,
  not_found: 404,
  invite_used: 409,
  invite_expired: 409,
  version_conflict: 409,
  stale_assignment: 409,
  invalid_transition: 409,
  dependency_cycle: 409,
  idempotency_conflict: 409,
  invalid_owner: 422,
  invalid_input: 400,
};

/**
 * Human-facing JSON API under /api. Every route requires the admin token. The
 * service layer is the same one the MCP tools use. The API adds no business rules
 * of its own, so a human action is subject to the same version, owner and
 * approver checks as an agent action.
 */
export async function handleAdminApi(request: Request, url: URL, services: Services, adminToken: string | undefined): Promise<Response> {
  if (adminToken === undefined) {
    return json(503, { error: { code: 'admin_disabled', message: 'Set PATCHGEIST_ADMIN_TOKEN to enable the admin API.' } });
  }
  if (!tokenMatches(request.headers.get('authorization'), adminToken)) {
    return json(401, { error: { code: 'unauthorized', message: 'Missing or invalid admin token.' } });
  }
  try {
    return await route(request, url, services);
  } catch (error) {
    if (error instanceof DomainError) {
      return json(STATUS_BY_CODE[error.code] ?? 400, { error: { code: error.code, message: error.message } });
    }
    if (error instanceof ApiError) {
      return json(error.status, { error: { code: error.code, message: error.message } });
    }
    throw error;
  }
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function route(request: Request, url: URL, services: Services): Promise<Response> {
  const { method } = request;
  const path = url.pathname.replace(/\/+$/, '');
  const { db } = services;

  if (method === 'GET' && path === '/api/health') return json(200, { ok: true });

  if (method === 'GET' && path === '/api/projects') {
    const rows = db.prepare('SELECT id, name, created_at FROM projects ORDER BY created_at').all() as { id: string; name: string; created_at: string }[];
    return json(200, { projects: rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at })) });
  }

  if (method === 'POST' && path === '/api/projects') {
    const body = await readJson(request);
    return json(201, { id: services.identity.createProject(str(body, 'name')) });
  }

  const overview = /^\/api\/projects\/([^/]+)\/overview$/.exec(path);
  if (method === 'GET' && overview) return json(200, projectOverview(services, overview[1] as string));

  if (method === 'POST' && path === '/api/roles') {
    const body = await readJson(request);
    const permissions = body['permissions'] === undefined ? [] : strArray(body, 'permissions');
    const id = services.identity.createRole(str(body, 'projectId'), str(body, 'name'), str(body, 'profile'), permissions as Permission[]);
    return json(201, { id });
  }

  if (method === 'POST' && path === '/api/invitations') {
    const body = await readJson(request);
    const invite = services.identity.createInvitation({
      projectId: str(body, 'projectId'),
      roleId: str(body, 'roleId'),
      ttlMs: ttlMs(body),
    });
    return json(201, { code: invite.code, invitationId: invite.invitationId, expiresAt: invite.expiresAt });
  }

  if (method === 'POST' && path === '/api/takeover-invitations') {
    const body = await readJson(request);
    const invite = services.identity.createTakeoverInvitation({
      projectId: str(body, 'projectId'),
      roleId: str(body, 'roleId'),
      fromActorId: str(body, 'fromActorId'),
      issueIds: strArray(body, 'issueIds'),
      ttlMs: ttlMs(body),
    });
    return json(201, { code: invite.code, invitationId: invite.invitationId, expiresAt: invite.expiresAt, issueIds: invite.issueIds });
  }

  if (method === 'POST' && path === '/api/humans') {
    const body = await readJson(request);
    const id = services.identity.createHumanActor({
      projectId: str(body, 'projectId'),
      roleId: str(body, 'roleId'),
      displayName: str(body, 'displayName'),
    });
    return json(201, { actorId: id });
  }

  if (method === 'GET' && path === '/api/issues') {
    const projectId = url.searchParams.get('projectId');
    if (!projectId) throw new ApiError(400, 'invalid_input', 'projectId is required.');
    return json(200, { issues: listIssues(db, projectId) });
  }

  const issueRoute = /^\/api\/issues\/([^/]+)(\/transition)?$/.exec(path);
  if (issueRoute) {
    const issueId = issueRoute[1] as string;
    if (method === 'GET' && !issueRoute[2]) {
      const actorId = requiredParam(url, 'actorId');
      const limit = clampLimit(optionalInt(url.searchParams.get('limit')));
      const thread = services.messages.readThread({ actorId, issueId, cursor: url.searchParams.get('cursor') ?? undefined, limit });
      return json(200, {
        issue: issueViewJson(services.issues.getIssue({ actorId, issueId })),
        messages: { items: thread.messages.items.map(messageJson), nextCursor: thread.messages.nextCursor },
      });
    }
    if (method === 'POST' && issueRoute[2]) {
      const body = await readJson(request);
      const action = str(body, 'action') as IssueAction;
      if (!ISSUE_ACTIONS.includes(action)) throw new ApiError(400, 'invalid_input', 'Unknown action.');
      const updated = services.issues.transition({
        actorId: str(body, 'actorId'),
        issueId,
        action,
        expectedVersion: int(body, 'expectedVersion'),
        expectedAssignmentVersion: optionalIntBody(body, 'expectedAssignmentVersion'),
      });
      return json(200, issueJson(updated));
    }
  }

  if (method === 'POST' && path === '/api/topics') {
    const body = await readJson(request);
    const topic = services.messages.createTopic({
      actorId: str(body, 'actorId'),
      title: str(body, 'title'),
      channelName: typeof body['channel'] === 'string' && body['channel'] !== '' ? (body['channel'] as string) : undefined,
    });
    return json(201, topicJson(topic));
  }

  const topicRoute = /^\/api\/topics\/([^/]+)(\/messages)?$/.exec(path);
  if (topicRoute) {
    const topicId = topicRoute[1] as string;
    if (method === 'GET' && !topicRoute[2]) {
      const actorId = requiredParam(url, 'actorId');
      const limit = clampLimit(optionalInt(url.searchParams.get('limit')));
      const thread = services.messages.readThread({ actorId, topicId, cursor: url.searchParams.get('cursor') ?? undefined, limit });
      return json(200, {
        topic: thread.topic ? topicJson(thread.topic) : null,
        messages: { items: thread.messages.items.map(messageJson), nextCursor: thread.messages.nextCursor },
      });
    }
    if (method === 'POST' && topicRoute[2]) {
      const body = await readJson(request);
      const message = services.messages.postMessage({
        actorId: str(body, 'actorId'),
        topicId,
        body: str(body, 'body'),
        mentions: body['mentions'] === undefined ? undefined : strArray(body, 'mentions'),
        requiresResponse: body['requiresResponse'] === true,
        replyToMessageId: optionalIntBody(body, 'replyToMessageId'),
      });
      return json(201, messageJson(message));
    }
  }

  const roleRoute = /^\/api\/roles\/([^/]+)$/.exec(path);
  if (method === 'PATCH' && roleRoute) {
    const body = await readJson(request);
    const permissions = strArray(body, 'permissions') as Permission[];
    const granted = services.identity.setRolePermissions(str(body, 'projectId'), roleRoute[1] as string, permissions);
    return json(200, { id: roleRoute[1], permissions: granted });
  }

  if (method === 'GET' && path === '/api/proposals') {
    const actorId = requiredParam(url, 'actorId');
    const page = services.proposals.list({ actorId, cursor: url.searchParams.get('cursor') ?? undefined, limit: optionalInt(url.searchParams.get('limit')) });
    return json(200, { items: page.items.map(proposalJson), nextCursor: page.nextCursor });
  }

  const decideRoute = /^\/api\/proposals\/([^/]+)\/decide$/.exec(path);
  if (method === 'POST' && decideRoute) {
    const body = await readJson(request);
    const decision = str(body, 'decision');
    if (decision !== 'approve' && decision !== 'reject') throw new ApiError(400, 'invalid_input', 'decision must be approve or reject.');
    const reason = typeof body['reason'] === 'string' ? (body['reason'] as string) : undefined;
    const decided = services.proposals.decide({ actorId: str(body, 'actorId'), proposalId: decideRoute[1] as string, decision, reason });
    return json(200, proposalJson(decided));
  }
  const inbox = /^\/api\/actors\/([^/]+)\/inbox$/.exec(path);
  if (method === 'GET' && inbox) {
    const actorId = inbox[1] as string;
    const sync = syncActor(db, actorId, { cursor: url.searchParams.get('cursor') ?? undefined, limit: optionalInt(url.searchParams.get('limit')) });
    return json(200, {
      ownedIssues: sync.ownedIssues.map((i) => ({ id: i.id, title: i.title, status: i.status, assignmentVersion: i.assignmentVersion, version: i.version })),
      inbox: { items: sync.inbox.items.map((i) => ({ id: i.id, eventId: i.eventId, kind: i.kind, issueId: i.issueId, createdAt: i.createdAt, ackedAt: i.ackedAt })), nextCursor: sync.inbox.nextCursor },
      pendingResponses: sync.pendingResponses.map(messageJson),
    });
  }

  if (method === 'GET' && path === '/api/events') {
    const projectId = requiredParam(url, 'projectId');
    const latest = optionalInt(url.searchParams.get('latest'));
    if (latest !== undefined) {
      // Newest first, without paging. Used by the home page feed.
      const count = clampLimit(latest);
      const newest = db
        .prepare('SELECT id, actor_id, type, payload, created_at FROM events WHERE project_id = ? ORDER BY id DESC LIMIT ?')
        .all(projectId, count) as { id: number; actor_id: string | null; type: string; payload: string; created_at: string }[];
      return json(200, {
        items: newest.map((r) => ({ id: r.id, actorId: r.actor_id, type: r.type, payload: JSON.parse(r.payload) as unknown, createdAt: r.created_at })),
        nextCursor: null,
      });
    }
    const limit = clampLimit(optionalInt(url.searchParams.get('limit')));
    const cursor = parseCursor(url.searchParams.get('cursor') ?? undefined);
    const rows = db
      .prepare('SELECT id, actor_id, type, payload, created_at FROM events WHERE project_id = ? AND id > ? ORDER BY id LIMIT ?')
      .all(projectId, cursor, limit + 1) as { id: number; actor_id: string | null; type: string; payload: string; created_at: string }[];
    const page = toPage(
      rows.map((r) => ({ id: r.id, actorId: r.actor_id, type: r.type, payload: JSON.parse(r.payload) as unknown, createdAt: r.created_at })),
      limit,
    );
    return json(200, { items: page.items, nextCursor: page.nextCursor });
  }

  if (method === 'GET' && path === '/api/handoffs') {
    const projectId = requiredParam(url, 'projectId');
    const rows = db
      .prepare(
        `SELECT h.id, h.issue_id, h.from_actor_id, h.to_actor_id, h.old_assignment_version, h.new_assignment_version, h.reason, h.created_at
         FROM handoffs h WHERE h.project_id = ? ORDER BY h.id DESC LIMIT 200`,
      )
      .all(projectId) as Record<string, string | number>[];
    return json(200, {
      handoffs: rows.map((r) => ({
        id: r['id'],
        issueId: r['issue_id'],
        fromActorId: r['from_actor_id'],
        toActorId: r['to_actor_id'],
        oldAssignmentVersion: r['old_assignment_version'],
        newAssignmentVersion: r['new_assignment_version'],
        reason: r['reason'],
        createdAt: r['created_at'],
      })),
    });
  }

  throw new ApiError(404, 'not_found', 'No such admin route.');
}

/** Everything the overview page needs, in one read. */
function projectOverview(services: Services, projectId: string): Record<string, unknown> {
  const db: DatabaseSync = services.db;
  const project = db.prepare('SELECT id, name FROM projects WHERE id = ?').get(projectId) as { id: string; name: string } | undefined;
  if (!project) throw new DomainError('not_found', 'Project not found.');

  const roleRows = db.prepare('SELECT id, name, profile, permissions FROM roles WHERE project_id = ? ORDER BY name').all(projectId) as { id: string; name: string; profile: string; permissions: string }[];
  const roles = roleRows.map((r) => ({ id: r.id, name: r.name, profile: r.profile, permissions: JSON.parse(r.permissions) as string[] }));
  const actors = db
    .prepare(
      `SELECT a.id, a.display_name, a.kind, a.status, r.name AS role_name,
              (SELECT MAX(s.last_seen_at) FROM app_sessions s WHERE s.actor_id = a.id) AS last_seen_at
       FROM actors a JOIN roles r ON r.id = a.role_id WHERE a.project_id = ? ORDER BY a.created_at, a.id`,
    )
    .all(projectId) as { id: string; display_name: string; kind: string; status: string; role_name: string; last_seen_at: string | null }[];
  const topics = db
    .prepare('SELECT id, title, created_at FROM topics WHERE project_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(projectId) as { id: string; title: string; created_at: string }[];
  const issues = listIssues(db, projectId);

  return {
    project: { id: project.id, name: project.name },
    roles,
    members: actors.map((a) => ({
      actorId: a.id,
      displayName: a.display_name,
      kind: a.kind,
      role: a.role_name,
      status: a.status,
      lastSeenAt: a.last_seen_at,
    })),
    topics: topics.map((t) => ({ id: t.id, title: t.title, createdAt: t.created_at })),
    issues,
  };
}

/** Admin read of recent issues in a project. Admin reads do not need an acting identity. */
function listIssues(db: DatabaseSync, projectId: string): Record<string, unknown>[] {
  const rows = db
    .prepare(
      `SELECT id, project_id, title, goal, acceptance, status, owner_actor_id, reviewer_actor_id,
              created_by_actor_id, assignment_version, version, created_at, updated_at
       FROM issues WHERE project_id = ? ORDER BY created_at DESC, id LIMIT 200`,
    )
    .all(projectId) as Record<string, string | number | null>[];
  return rows.map((r) => ({
    id: r['id'],
    projectId: r['project_id'],
    title: r['title'],
    goal: r['goal'],
    acceptance: r['acceptance'],
    status: r['status'],
    ownerActorId: r['owner_actor_id'],
    reviewerActorId: r['reviewer_actor_id'],
    createdByActorId: r['created_by_actor_id'],
    assignmentVersion: r['assignment_version'],
    version: r['version'],
    createdAt: r['created_at'],
    updatedAt: r['updated_at'],
  }));
}
function issueJson(issue: IssueRecord | IssueView): Record<string, unknown> {
  const base = {
    id: issue.id,
    projectId: issue.projectId,
    title: issue.title,
    goal: issue.goal,
    acceptance: issue.acceptance,
    status: issue.status,
    ownerActorId: issue.ownerActorId,
    reviewerActorId: issue.reviewerActorId,
    createdByActorId: issue.createdByActorId,
    assignmentVersion: issue.assignmentVersion,
    version: issue.version,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
  };
  return 'unmetBlockers' in issue ? { ...base, unmetBlockers: [...issue.unmetBlockers] } : base;
}

function issueViewJson(view: IssueView): Record<string, unknown> {
  return issueJson(view);
}

function proposalJson(p: ProposalRecord): Record<string, unknown> {
  return {
    id: p.id,
    kind: p.kind,
    status: p.status,
    requestedByActorId: p.requestedByActorId,
    decidedByActorId: p.decidedByActorId,
    decisionReason: p.decisionReason,
    payload: p.payload,
    result: p.result,
    createdAt: p.createdAt,
    decidedAt: p.decidedAt,
    claimedAt: p.claimedAt,
  };
}
function topicJson(t: TopicRecord): Record<string, unknown> {
  return {
    id: t.id,
    projectId: t.projectId,
    channel: t.channelName,
    title: t.title,
    createdByActorId: t.createdByActorId,
    createdAt: t.createdAt,
  };
}

function messageJson(m: MessageRecord): Record<string, unknown> {
  return {
    id: m.id,
    authorActorId: m.authorActorId,
    topicId: m.topicId,
    issueId: m.issueId,
    body: m.body,
    mentions: [...m.mentions],
    requiresResponse: m.requiresResponse,
    replyToMessageId: m.replyToMessageId,
    createdAt: m.createdAt,
  };
}

// ----- request helpers -----

function tokenMatches(header: string | null, expected: string): boolean {
  if (!header || !header.startsWith('Bearer ')) return false;
  // Hash both sides so the comparison is always over equal-length buffers.
  const given = createHash('sha256').update(header.slice('Bearer '.length), 'utf8').digest();
  const wanted = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(given, wanted);
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) throw new ApiError(415, 'invalid_input', 'Send application/json.');
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) throw new ApiError(413, 'invalid_input', 'Request body is too large.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, 'invalid_input', 'Body is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new ApiError(400, 'invalid_input', 'Body must be an object.');
  return parsed as Record<string, unknown>;
}

function str(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== 'string' || value.length === 0) throw new ApiError(400, 'invalid_input', `${key} must be a non-empty string.`);
  return value;
}

function strArray(body: Record<string, unknown>, key: string): string[] {
  const value = body[key];
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) throw new ApiError(400, 'invalid_input', `${key} must be an array of strings.`);
  return value as string[];
}

function int(body: Record<string, unknown>, key: string): number {
  const value = body[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new ApiError(400, 'invalid_input', `${key} must be an integer.`);
  return value;
}

function optionalIntBody(body: Record<string, unknown>, key: string): number | undefined {
  return body[key] === undefined ? undefined : int(body, key);
}

function ttlMs(body: Record<string, unknown>): number | undefined {
  if (body['ttlMinutes'] === undefined) return undefined;
  const minutes = int(body, 'ttlMinutes');
  if (minutes < 1 || minutes > 7 * 24 * 60) throw new ApiError(400, 'invalid_input', 'ttlMinutes must be 1 to 10080.');
  return minutes * 60 * 1000;
}

function optionalInt(value: string | null): number | undefined {
  if (value === null || value === '') return undefined;
  if (!/^\d+$/.test(value)) throw new ApiError(400, 'invalid_input', 'Expected a whole number.');
  return Number(value);
}

function requiredParam(url: URL, name: string): string {
  const value = url.searchParams.get(name);
  if (!value) throw new ApiError(400, 'invalid_input', `${name} is required.`);
  return value;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
