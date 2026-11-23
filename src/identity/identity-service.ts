import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withImmediateTransaction } from '../db/database.js';
import { DomainError } from './errors.js';
import { digestToken, generateCapability, generateInviteCode } from './tokens.js';

const DEFAULT_INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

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
  readonly displayName: string;
  readonly clientLabel?: string | undefined;
}

export interface JoinResult {
  readonly actorId: string;
  readonly appSessionId: string;
  readonly projectId: string;
  readonly role: RoleSummary;
  readonly sessionCapability: string;
  readonly sessionExpiresAt: string;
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

/**
 * Identity core for T01: project and role administration, one-time invitations,
 * `new` joins that create a fresh Actor and AppSession, and capability
 * resolution. Business tools must call `resolveCapability`; nothing here reads
 * an actor id from caller input.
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
  createRole(projectId: string, name: string, profile: string): string {
    this.requireProject(projectId);
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO roles (id, project_id, name, profile, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, projectId, requireText(name, 'role name', 40), requireText(profile, 'role profile', 4000), this.iso());
    return id;
  }

  /**
   * Creates a one-time invitation. The returned code is shown once; the
   * database keeps only its digest.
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
   * Redeems a `new` invitation. The invitation consumption (compare-and-set on
   * `used_at IS NULL`), Actor creation, AppSession creation, and audit event
   * are one transaction. Two concurrent redemptions of the same code cannot both
   * succeed, and a failure rolls back the consumption.
   */
  join(input: JoinInput): JoinResult {
    const displayName = requireText(input.displayName, 'display name', 64);
    const clientLabel = input.clientLabel === undefined ? null : requireText(input.clientLabel, 'client label', 64);
    const codeHash = digestToken(input.inviteCode);

    return withImmediateTransaction(this.db, () => {
      const invitation = this.db
        .prepare('SELECT id, project_id, role_id, mode, expires_at, used_at FROM invitations WHERE code_hash = ?')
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
      if (invitation.mode !== 'new') {
        throw new DomainError('scope_denied', 'Invitation does not allow this join mode.');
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
          JSON.stringify({ invitation_id: invitation.id, app_session_id: appSessionId, role_id: invitation.role_id }),
          now,
        );

      const role = this.loadRole(invitation.role_id);
      return {
        actorId,
        appSessionId,
        projectId: invitation.project_id,
        role,
        sessionCapability: capability,
        sessionExpiresAt,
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
