import { randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withImmediateTransaction } from '../db/database.js';
import { DomainError } from './errors.js';
import { digestToken, generateCapability, generateInviteCode } from './tokens.js';

const DEFAULT_INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TAKEOVER_ISSUES = 50;
const TERMINAL_STATUSES = new Set(['done', 'cancelled']);

export type JoinMode = 'new' | 'takeover';

/** Permissions a role may hold. propose lets an Actor file proposals; pprove lets it decide them. */
export const PERMISSIONS = ['propose', 'approve'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export interface IdentityServiceOptions {
  readonly now?: () => Date;
  readonly sessionTtlMs?: number;
}

export interface RoleSummary {
  readonly id: string;
  readonly name: string;
  readonly profile: string;
}

export interface JoinInput {
  readonly inviteCode: string;
  /** Must equal the mode the invitation was issued for. Defaults to `new`. */
  readonly mode?: JoinMode;
  /** Optional. Falls back to clientLabel, then to a generated name such as Agent-3f9a2c. */
  readonly displayName?: string | undefined;
  readonly clientLabel?: string | undefined;
}

/** Minimal handoff packet for one issue moved to the joining Actor. */
export interface HandoffIssue {
  readonly issueId: string;
  readonly title: string;
  readonly goal: string;
  readonly acceptance: string;
  readonly status: string;
  readonly fromActorId: string;
  readonly assignmentVersion: number;
}

export interface JoinResult {
  readonly actorId: string;
  readonly appSessionId: string;
  readonly projectId: string;
  readonly role: RoleSummary;
  readonly sessionCapability: string;
  readonly sessionExpiresAt: string;
  /** Present only for `takeover` joins. */
  readonly handoffIssues?: readonly HandoffIssue[];
}

export interface ResolvedActor {
  readonly actorId: string;
  readonly appSessionId: string;
  readonly projectId: string;
  readonly role: RoleSummary;
  readonly displayName: string;
}

interface InvitationRow {
  id: string;
  project_id: string;
  role_id: string;
  mode: string;
  issue_scope: string | null;
  from_actor_id: string | null;
  expires_at: string;
  used_at: string | null;
}

interface SessionRow {
  id: string;
  actor_id: string;
  expires_at: string;
  revoked_at: string | null;
  project_id: string;
  role_id: string;
  display_name: string;
  actor_status: string;
  role_name: string;
  role_profile: string;
}

interface IssueRow {
  id: string;
  project_id: string;
  title: string;
  goal: string;
  acceptance: string;
  status: string;
  owner_actor_id: string;
  assignment_version: number;
}

/**
 * Identity core: project and role administration, one-time invitations for
 * `new` joins and `takeover` joins, and capability resolution. Business tools
 * must call `resolveCapability`. Nothing here reads an actor id from caller input.
 */
export class IdentityService {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;
  private readonly sessionTtlMs: number;

  constructor(db: DatabaseSync, options: IdentityServiceOptions = {}) {
    this.db = db;
    this.now = options.now ?? (() => new Date());
    this.sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  }

  /** Administrative operation. Not exposed as an MCP tool. */
  createProject(name: string): string {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO projects (id, name, created_at) VALUES (?, ?, ?)')
      .run(id, requireText(name, 'project name', 80), this.iso());
    return id;
  }

  /** Administrative operation. Not exposed as an MCP tool. */
  createRole(projectId: string, name: string, profile: string, permissions: readonly Permission[] = []): string {
    this.requireProject(projectId);
    const granted = [...new Set(permissions)];
    for (const p of granted) {
      if (!PERMISSIONS.includes(p)) throw new DomainError('invalid_input', `Unknown permission .`);
    }
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO roles (id, project_id, name, profile, permissions, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, projectId, requireText(name, 'role name', 40), requireText(profile, 'role profile', 4000), JSON.stringify(granted), this.iso());
    return id;
  }

  /**
   * Administrative operation. Replaces a role's permissions. Takes effect at the next
   * check, for every Actor in the role. The previous and new sets are recorded as an event.
   */
  setRolePermissions(projectId: string, roleId: string, permissions: readonly Permission[]): string[] {
    this.requireRole(projectId, roleId);
    const granted = [...new Set(permissions)];
    for (const p of granted) {
      if (!PERMISSIONS.includes(p)) throw new DomainError('invalid_input', `Unknown permission ${p}.`);
    }
    return withImmediateTransaction(this.db, () => {
      const before = (this.db.prepare('SELECT permissions FROM roles WHERE id = ?').get(roleId) as { permissions: string }).permissions;
      const now = this.iso();
      this.db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(granted), roleId);
      this.db
        .prepare('INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, NULL, ?, ?, ?)')
        .run(projectId, 'role.permissions_changed', JSON.stringify({ role_id: roleId, before: JSON.parse(before), after: granted }), now);
      return granted;
    });
  }
  /**
   * Administrative operation. Creates a human Actor for a person who works in the
   * Web UI. Humans hold no session capability. They act only through the admin
   * API, which the operator protects with the admin token. They cannot own issues.
   */
  createHumanActor(options: { projectId: string; roleId: string; displayName: string }): string {
    this.requireRole(options.projectId, options.roleId);
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO actors (id, project_id, role_id, kind, display_name, status, created_at)
         VALUES (?, ?, ?, 'human', ?, 'active', ?)`,
      )
      .run(id, options.projectId, options.roleId, requireText(options.displayName, 'display name', 64), this.iso());
    return id;
  }
  /**
   * Creates a one-time invitation for a new Actor. The returned code is shown
   * once; the database keeps only its digest.
   */
  createInvitation(options: { projectId: string; roleId: string; ttlMs?: number }): { code: string; invitationId: string; expiresAt: string } {
    this.requireRole(options.projectId, options.roleId);
    const code = generateInviteCode();
    const id = randomUUID();
    const expiresAt = new Date(this.now().getTime() + (options.ttlMs ?? DEFAULT_INVITE_TTL_MS)).toISOString();
    this.db
      .prepare(
        `INSERT INTO invitations (id, project_id, role_id, mode, code_hash, created_at, expires_at)
         VALUES (?, ?, ?, 'new', ?, ?, ?)`,
      )
      .run(id, options.projectId, options.roleId, digestToken(code), this.iso(), expiresAt);
    return { code, invitationId: id, expiresAt };
  }

  /**
   * Creates a one-time invitation that lets a new Actor take over specific
   * issues from a named predecessor. Each listed issue must currently be owned by
   * that predecessor and must not be finished. The invitation is bound to these
   * issue ids; it cannot move any other issue.
   */
  createTakeoverInvitation(options: {
    projectId: string;
    roleId: string;
    fromActorId: string;
    issueIds: readonly string[];
    ttlMs?: number;
  }): { code: string; invitationId: string; expiresAt: string; issueIds: string[] } {
    const issueIds = [...new Set(options.issueIds)];
    if (issueIds.length === 0 || issueIds.length > MAX_TAKEOVER_ISSUES) {
      throw new DomainError('invalid_input', `A takeover invitation must name 1-${MAX_TAKEOVER_ISSUES} issues.`);
    }
    return withImmediateTransaction(this.db, () => {
      this.requireRole(options.projectId, options.roleId);
      const predecessor = this.db
        .prepare('SELECT project_id, status FROM actors WHERE id = ?')
        .get(options.fromActorId) as { project_id: string; status: string } | undefined;
      if (!predecessor || predecessor.project_id !== options.projectId) {
        throw new DomainError('not_found', 'Predecessor Actor not found in this project.');
      }
      for (const issueId of issueIds) {
        const issue = this.loadIssue(issueId);
        if (issue.project_id !== options.projectId) throw new DomainError('not_found', 'Issue not found in this project.');
        if (issue.owner_actor_id !== options.fromActorId) {
          throw new DomainError('invalid_owner', `Issue ${issueId} is not owned by the named predecessor.`);
        }
        if (TERMINAL_STATUSES.has(issue.status)) {
          throw new DomainError('invalid_transition', `Issue ${issueId} is ${issue.status} and cannot be taken over.`);
        }
      }

      const code = generateInviteCode();
      const id = randomUUID();
      const expiresAt = new Date(this.now().getTime() + (options.ttlMs ?? DEFAULT_INVITE_TTL_MS)).toISOString();
      this.db
        .prepare(
          `INSERT INTO invitations (id, project_id, role_id, mode, code_hash, issue_scope, from_actor_id, created_at, expires_at)
           VALUES (?, ?, ?, 'takeover', ?, ?, ?, ?, ?)`,
        )
        .run(id, options.projectId, options.roleId, digestToken(code), JSON.stringify(issueIds), options.fromActorId, this.iso(), expiresAt);
      return { code, invitationId: id, expiresAt, issueIds };
    });
  }

  /**
   * Redeems an invitation. In one transaction: consume the invitation
   * (compare-and-set on `used_at IS NULL`), create the Actor and AppSession, and,
   * for `takeover`, move each scoped issue to the new Actor. Any failure rolls
   * back everything, so the invitation remains unused.
   */
  join(input: JoinInput): JoinResult {
    const mode: JoinMode = input.mode ?? 'new';
    const generatedName = `Agent-${randomBytes(3).toString('hex')}`;
    const displayName = requireText(input.displayName ?? input.clientLabel ?? generatedName, 'display name', 64);
    const clientLabel = input.clientLabel === undefined ? null : requireText(input.clientLabel, 'client label', 64);
    const codeHash = digestToken(input.inviteCode);

    return withImmediateTransaction(this.db, () => {
      const invitation = this.db
        .prepare(
          `SELECT id, project_id, role_id, mode, issue_scope, from_actor_id, expires_at, used_at
           FROM invitations WHERE code_hash = ?`,
        )
        .get(codeHash) as InvitationRow | undefined;
      if (!invitation) {
        throw new DomainError('unauthorized', 'Invitation code is not recognised.');
      }
      if (invitation.used_at !== null) {
        throw new DomainError('invite_used', 'Invitation code has already been used.');
      }
      if (invitation.expires_at <= this.iso()) {
        throw new DomainError('invite_expired', 'Invitation code has expired.');
      }
      if (invitation.mode !== mode) {
        throw new DomainError('scope_denied', `Invitation was issued for mode ${invitation.mode}, not ${mode}.`);
      }

      const actorId = randomUUID();
      const appSessionId = randomUUID();
      const capability = generateCapability();
      const now = this.iso();
      const sessionExpiresAt = new Date(this.now().getTime() + this.sessionTtlMs).toISOString();

      this.db
        .prepare(
          `INSERT INTO actors (id, project_id, role_id, kind, display_name, status, created_at)
           VALUES (?, ?, ?, 'agent', ?, 'active', ?)`,
        )
        .run(actorId, invitation.project_id, invitation.role_id, displayName, now);

      const consumed = this.db
        .prepare('UPDATE invitations SET used_at = ?, used_by_actor_id = ? WHERE id = ? AND used_at IS NULL')
        .run(now, actorId, invitation.id);
      if (Number(consumed.changes) !== 1) {
        throw new DomainError('invite_used', 'Invitation code has already been used.');
      }

      this.db
        .prepare(
          `INSERT INTO app_sessions (id, actor_id, client_label, capability_hash, created_at, expires_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(appSessionId, actorId, clientLabel, digestToken(capability), now, sessionExpiresAt, now);

      this.db
        .prepare('INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(
          invitation.project_id,
          actorId,
          'actor.joined',
          JSON.stringify({ invitation_id: invitation.id, app_session_id: appSessionId, role_id: invitation.role_id, mode }),
          now,
        );

      const handoffIssues = mode === 'takeover' ? this.applyTakeover(invitation, actorId, now) : undefined;

      const role = this.loadRole(invitation.role_id);
      return {
        actorId,
        appSessionId,
        projectId: invitation.project_id,
        role,
        sessionCapability: capability,
        sessionExpiresAt,
        ...(handoffIssues !== undefined ? { handoffIssues } : {}),
      };
    });
  }

  /**
   * Maps a presented capability to its Actor. Throws when the token is missing,
   * unknown, revoked, expired, or belongs to a disabled Actor. The result depends
   * only on the token, never on any actor id supplied by the caller.
   */
  resolveCapability(token: string | undefined | null): ResolvedActor {
    if (!token) {
      throw new DomainError('session_required', 'This tool requires a session capability.');
    }
    const row = this.db
      .prepare(
        `SELECT s.id, s.actor_id, s.expires_at, s.revoked_at,
                a.project_id, a.role_id, a.display_name, a.status AS actor_status,
                r.name AS role_name, r.profile AS role_profile
         FROM app_sessions s
         JOIN actors a ON a.id = s.actor_id
         JOIN roles r ON r.id = a.role_id
         WHERE s.capability_hash = ?`,
      )
      .get(digestToken(token)) as SessionRow | undefined;

    if (!row || row.revoked_at !== null) {
      throw new DomainError('unauthorized', 'Session capability is not valid.');
    }
    if (row.expires_at <= this.iso()) {
      throw new DomainError('session_expired', 'Session capability has expired.');
    }
    if (row.actor_status !== 'active') {
      throw new DomainError('actor_disabled', 'The Actor for this session is disabled.');
    }

    this.db.prepare('UPDATE app_sessions SET last_seen_at = ? WHERE id = ?').run(this.iso(), row.id);

    return {
      actorId: row.actor_id,
      appSessionId: row.id,
      projectId: row.project_id,
      role: { id: row.role_id, name: row.role_name, profile: row.role_profile },
      displayName: row.display_name,
    };
  }

  /** Administrative operation. Revokes one AppSession; the Actor and its history remain. */
  revokeSession(appSessionId: string): void {
    const result = this.db
      .prepare('UPDATE app_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(this.iso(), appSessionId);
    if (Number(result.changes) !== 1) {
      throw new DomainError('not_found', 'Session not found or already revoked.');
    }
  }

  /**
   * Moves every scoped issue from the predecessor to the new Actor. Each move
   * checks the owner, bumps `assignment_version` and `version`, and writes a
   * handoff row, an event, and one inbox row for each of the two Actors. Runs
   * inside the join transaction.
   */
  private applyTakeover(invitation: InvitationRow, newActorId: string, now: string): HandoffIssue[] {
    const scope = JSON.parse(invitation.issue_scope ?? '[]') as string[];
    const fromActorId = invitation.from_actor_id;
    if (!fromActorId || scope.length === 0) {
      throw new DomainError('scope_denied', 'Takeover invitation has no predecessor or issue scope.');
    }
    if (fromActorId === newActorId) {
      throw new DomainError('scope_denied', 'An Actor cannot take over its own issues.');
    }

    const moved: HandoffIssue[] = [];
    for (const issueId of scope) {
      const issue = this.loadIssue(issueId);
      if (issue.project_id !== invitation.project_id) {
        throw new DomainError('not_found', 'Issue not found in this project.');
      }
      if (issue.owner_actor_id !== fromActorId) {
        throw new DomainError('stale_assignment', `Issue ${issueId} is no longer owned by the predecessor.`);
      }
      if (TERMINAL_STATUSES.has(issue.status)) {
        throw new DomainError('invalid_transition', `Issue ${issueId} is ${issue.status} and cannot be taken over.`);
      }

      const newVersion = issue.assignment_version + 1;
      const updated = this.db
        .prepare(
          `UPDATE issues
           SET owner_actor_id = ?, assignment_version = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND owner_actor_id = ? AND assignment_version = ?`,
        )
        .run(newActorId, newVersion, now, issueId, fromActorId, issue.assignment_version);
      if (Number(updated.changes) !== 1) {
        throw new DomainError('stale_assignment', `Issue ${issueId} changed while it was being taken over.`);
      }

      this.db
        .prepare(
          `INSERT INTO handoffs (project_id, issue_id, from_actor_id, to_actor_id, invitation_id,
                                 old_assignment_version, new_assignment_version, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'takeover', ?)`,
        )
        .run(invitation.project_id, issueId, fromActorId, newActorId, invitation.id, issue.assignment_version, newVersion, now);

      const payload = JSON.stringify({
        issue_id: issueId,
        from_actor_id: fromActorId,
        to_actor_id: newActorId,
        old_assignment_version: issue.assignment_version,
        new_assignment_version: newVersion,
      });
      const event = this.db
        .prepare('INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(invitation.project_id, newActorId, 'issue.reassigned', payload, now);
      const eventId = Number(event.lastInsertRowid);
      for (const recipient of [fromActorId, newActorId]) {
        this.db
          .prepare(
            `INSERT INTO inbox (project_id, recipient_actor_id, event_id, kind, issue_id, created_at)
             VALUES (?, ?, ?, 'issue.reassigned', ?, ?)`,
          )
          .run(invitation.project_id, recipient, eventId, issueId, now);
      }

      moved.push({
        issueId,
        title: issue.title,
        goal: issue.goal,
        acceptance: issue.acceptance,
        status: issue.status,
        fromActorId,
        assignmentVersion: newVersion,
      });
    }
    return moved;
  }

  private loadIssue(issueId: string): IssueRow {
    const row = this.db
      .prepare(
        'SELECT id, project_id, title, goal, acceptance, status, owner_actor_id, assignment_version FROM issues WHERE id = ?',
      )
      .get(issueId) as IssueRow | undefined;
    if (!row) throw new DomainError('not_found', `Issue ${issueId} not found.`);
    return row;
  }

  private loadRole(roleId: string): RoleSummary {
    const row = this.db.prepare('SELECT id, name, profile FROM roles WHERE id = ?').get(roleId) as RoleSummary | undefined;
    if (!row) {
      throw new DomainError('not_found', 'Role not found.');
    }
    return row;
  }

  private requireProject(projectId: string): void {
    const row = this.db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!row) throw new DomainError('not_found', 'Project not found.');
  }

  private requireRole(projectId: string, roleId: string): void {
    const row = this.db.prepare('SELECT id FROM roles WHERE id = ? AND project_id = ?').get(roleId, projectId);
    if (!row) throw new DomainError('not_found', 'Role not found in this project.');
  }

  private iso(): string {
    return this.now().toISOString();
  }
}

function requireText(value: string, field: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw new DomainError('invalid_input', `${field} must be 1-${maxLength} characters.`);
  }
  return trimmed;
}
