import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withImmediateTransaction } from '../db/database.js';
import { clampLimit, toPage, parseCursor, type Page } from '../db/pagination.js';
import { DomainError } from '../identity/errors.js';
import type { IdentityService, Permission } from '../identity/identity-service.js';
import type { IssueService } from './issue-service.js';

export const PROPOSAL_KINDS = ['invite.new', 'invite.takeover', 'task.dispatch'] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export type ProposalStatus = 'pending' | 'approved' | 'rejected' | 'executed' | 'claimed';

export interface NewInvitePayload {
  roleId: string;
  ttlMinutes?: number | undefined;
}

export interface TakeoverPayload {
  roleId: string;
  fromActorId: string;
  issueIds: string[];
  ttlMinutes?: number | undefined;
}

export interface DispatchPayload {
  ownerActorId: string;
  reviewerActorId?: string | undefined;
  title: string;
  goal: string;
  acceptance: string;
}

export type ProposalPayload = NewInvitePayload | TakeoverPayload | DispatchPayload;

export interface ProposalRecord {
  readonly id: string;
  readonly projectId: string;
  readonly kind: ProposalKind;
  readonly requestedByActorId: string;
  readonly status: ProposalStatus;
  readonly payload: Record<string, unknown>;
  readonly decidedByActorId: string | null;
  readonly decisionReason: string | null;
  /** Outcome that is safe to show: ids and expiry only. Invitation codes are never stored or listed here. */
  readonly result: Record<string, unknown> | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  readonly claimedAt: string | null;
}

interface ProposalRow {
  id: string;
  project_id: string;
  kind: ProposalKind;
  requested_by_actor_id: string;
  payload: string;
  status: ProposalStatus;
  decided_by_actor_id: string | null;
  decision_reason: string | null;
  result: string | null;
  created_at: string;
  decided_at: string | null;
  claimed_at: string | null;
}

interface MemberRow {
  id: string;
  project_id: string;
  kind: string;
  status: string;
  role_id: string;
  permissions: string;
}

/** Permissions the caller's role holds. Read from the database on every check, never from the request. */
export function permissionsOf(db: DatabaseSync, actorId: string): Permission[] {
  const row = db
    .prepare(
      `SELECT r.permissions FROM actors a JOIN roles r ON r.id = a.role_id WHERE a.id = ?`,
    )
    .get(actorId) as { permissions: string } | undefined;
  return row ? (JSON.parse(row.permissions) as Permission[]) : [];
}

/**
 * Proposals: a member asks for an action that only a decision-maker may approve.
 *
 * - `invite.new` and `invite.takeover` create an invitation when the requester claims
 *   the approved proposal. The code is returned once, to the requester, and is not stored.
 * - `task.dispatch` creates the issue at approval time, with the requester as creator.
 *
 * Rules: the requester needs `propose`; the decider needs `approve`; nobody decides
 * their own proposal; proposals never expire; dispatch targets only active agents in
 * the same project.
 */
export class ProposalService {
  private readonly db: DatabaseSync;
  private readonly identity: IdentityService;
  private readonly issues: IssueService;

  constructor(db: DatabaseSync, identity: IdentityService, issues: IssueService) {
    this.db = db;
    this.identity = identity;
    this.issues = issues;
  }

  request(input: { actorId: string; kind: ProposalKind; payload: Record<string, unknown> }): ProposalRecord {
    return withImmediateTransaction(this.db, () => {
      const requester = this.activeMember(input.actorId);
      if (!permissionsOf(this.db, input.actorId).includes('propose')) {
        throw new DomainError('scope_denied', 'Your role may not file proposals.');
      }
      if (!PROPOSAL_KINDS.includes(input.kind)) throw new DomainError('invalid_input', 'Unknown proposal kind.');
      const payload = this.validatePayload(requester.project_id, input.kind, input.payload);

      const id = randomUUID();
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO proposals (id, project_id, kind, requested_by_actor_id, payload, status, created_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .run(id, requester.project_id, input.kind, input.actorId, JSON.stringify(payload), now);
      this.recordEvent(requester.project_id, input.actorId, 'proposal.requested', { proposal_id: id, kind: input.kind }, now, []);
      return this.load(id);
    });
  }

  decide(input: { actorId: string; proposalId: string; decision: 'approve' | 'reject'; reason?: string | undefined }): ProposalRecord {
    return withImmediateTransaction(this.db, () => {
      const approver = this.activeMember(input.actorId);
      const proposal = this.loadRow(input.proposalId, approver.project_id);
      if (!permissionsOf(this.db, input.actorId).includes('approve')) {
        throw new DomainError('scope_denied', 'Your role may not approve proposals.');
      }
      if (proposal.requested_by_actor_id === input.actorId) {
        throw new DomainError('scope_denied', 'Nobody may decide their own proposal.');
      }
      if (proposal.status !== 'pending') {
        throw new DomainError('invalid_transition', `The proposal is already ${proposal.status}.`);
      }
      const reason = input.reason === undefined ? null : input.reason.trim().slice(0, 500) || null;
      const now = new Date().toISOString();

      if (input.decision === 'reject') {
        this.db
          .prepare("UPDATE proposals SET status = 'rejected', decided_by_actor_id = ?, decision_reason = ?, decided_at = ? WHERE id = ?")
          .run(input.actorId, reason, now, proposal.id);
      } else if (proposal.kind === 'task.dispatch') {
        const payload = JSON.parse(proposal.payload) as DispatchPayload;
        const issue = this.issues.createDispatchedIssue({
          actorId: proposal.requested_by_actor_id,
          ownerActorId: payload.ownerActorId,
          reviewerActorId: payload.reviewerActorId,
          title: payload.title,
          goal: payload.goal,
          acceptance: payload.acceptance,
        });
        this.db
          .prepare(
            "UPDATE proposals SET status = 'executed', decided_by_actor_id = ?, decision_reason = ?, decided_at = ?, result = ? WHERE id = ?",
          )
          .run(input.actorId, reason, now, JSON.stringify({ issue_id: issue.id }), proposal.id);
      } else {
        this.db
          .prepare("UPDATE proposals SET status = 'approved', decided_by_actor_id = ?, decision_reason = ?, decided_at = ? WHERE id = ?")
          .run(input.actorId, reason, now, proposal.id);
      }

      this.recordEvent(
        proposal.project_id,
        input.actorId,
        `proposal.${input.decision === 'approve' ? 'approved' : 'rejected'}`,
        { proposal_id: proposal.id, kind: proposal.kind },
        now,
        [proposal.requested_by_actor_id],
      );
      return this.load(proposal.id);
    });
  }

  /**
   * The requester takes the code for an approved invitation proposal. Only the
   * requester may claim, and only once. The code is created now, and returned only
   * in this response. It is not stored in plain text.
   */
  claim(input: { actorId: string; proposalId: string }): { proposal: ProposalRecord; inviteCode: string; expiresAt: string } {
    return withImmediateTransaction(this.db, () => {
      const requester = this.activeMember(input.actorId);
      const proposal = this.loadRow(input.proposalId, requester.project_id);
      if (proposal.requested_by_actor_id !== input.actorId) {
        throw new DomainError('scope_denied', 'Only the requester may claim this proposal.');
      }
      if (proposal.status === 'claimed') throw new DomainError('invalid_transition', 'This proposal was already claimed.');
      if (proposal.status !== 'approved') {
        throw new DomainError('invalid_transition', `The proposal is ${proposal.status}; only an approved invitation can be claimed.`);
      }

      const payload = JSON.parse(proposal.payload) as NewInvitePayload & Partial<TakeoverPayload>;
      const ttlMs = payload.ttlMinutes === undefined ? undefined : payload.ttlMinutes * 60 * 1000;
      const invite =
        proposal.kind === 'invite.takeover'
          ? this.identity.createTakeoverInvitation({
              projectId: proposal.project_id,
              roleId: payload.roleId,
              fromActorId: payload.fromActorId as string,
              issueIds: payload.issueIds as string[],
              ttlMs,
            })
          : this.identity.createInvitation({ projectId: proposal.project_id, roleId: payload.roleId, ttlMs });

      const now = new Date().toISOString();
      const result: Record<string, unknown> = { invitation_id: invite.invitationId, expires_at: invite.expiresAt };
      if ('issueIds' in invite) result['issue_ids'] = invite.issueIds;
      this.db
        .prepare("UPDATE proposals SET status = 'claimed', claimed_at = ?, result = ? WHERE id = ?")
        .run(now, JSON.stringify(result), proposal.id);
      this.recordEvent(proposal.project_id, input.actorId, 'proposal.claimed', { proposal_id: proposal.id, kind: proposal.kind }, now, []);
      return { proposal: this.load(proposal.id), inviteCode: invite.code, expiresAt: invite.expiresAt };
    });
  }

  /** Approvers see every proposal in the project. Anyone else sees only their own. */
  list(input: { actorId: string; cursor?: string | undefined; limit?: number | undefined }): Page<ProposalRecord> {
    const member = this.activeMember(input.actorId);
    const canDecide = permissionsOf(this.db, input.actorId).includes('approve');
    const limit = clampLimit(input.limit);
    const cursor = parseCursor(input.cursor);
    const rows = this.db
      .prepare(
        `SELECT p.rowid AS seq, p.* FROM proposals p
         WHERE p.project_id = ? AND p.rowid > ? AND (? = 1 OR p.requested_by_actor_id = ?)
         ORDER BY p.rowid LIMIT ?`,
      )
      .all(member.project_id, cursor, canDecide ? 1 : 0, input.actorId, limit + 1) as unknown as (ProposalRow & { seq: number })[];
    const page = toPage(rows.map((r) => ({ id: r.seq, record: toRecord(r) })), limit);
    return { items: page.items.map((i) => i.record), nextCursor: page.nextCursor };
  }

  /** Reads one proposal. Only its requester or an approver in the same project may read it. */
  get(input: { actorId: string; proposalId: string }): ProposalRecord {
    const member = this.activeMember(input.actorId);
    const proposal = this.loadRow(input.proposalId, member.project_id);
    const canDecide = permissionsOf(this.db, input.actorId).includes('approve');
    if (!canDecide && proposal.requested_by_actor_id !== input.actorId) {
      throw new DomainError('not_found', 'Proposal not found.');
    }
    return toRecord(proposal);
  }

  // ----- helpers -----

  private validatePayload(projectId: string, kind: ProposalKind, raw: Record<string, unknown>): Record<string, unknown> {
    const str = (key: string, max: number): string => {
      const v = raw[key];
      if (typeof v !== 'string' || v.trim().length === 0 || v.length > max) {
        throw new DomainError('invalid_input', `${key} must be 1-${max} characters.`);
      }
      return v.trim();
    };
    const ttl = (): number | undefined => {
      if (raw['ttlMinutes'] === undefined) return undefined;
      const v = raw['ttlMinutes'];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 7 * 24 * 60) {
        throw new DomainError('invalid_input', 'ttlMinutes must be 1 to 10080.');
      }
      return v;
    };
    const roleInProject = (roleId: string) => {
      const row = this.db.prepare('SELECT id FROM roles WHERE id = ? AND project_id = ?').get(roleId, projectId);
      if (!row) throw new DomainError('not_found', 'Role not found in this project.');
    };
    const agentInProject = (actorId: string, field: string) => {
      const row = this.db.prepare('SELECT project_id, kind, status FROM actors WHERE id = ?').get(actorId) as
        | { project_id: string; kind: string; status: string }
        | undefined;
      if (!row || row.project_id !== projectId || row.kind !== 'agent' || row.status !== 'active') {
        throw new DomainError('invalid_owner', `${field} must be an active agent in this project.`);
      }
    };

    if (kind === 'invite.new') {
      const roleId = str('roleId', 64);
      roleInProject(roleId);
      return { roleId, ...(ttl() !== undefined ? { ttlMinutes: ttl() } : {}) };
    }
    if (kind === 'invite.takeover') {
      const roleId = str('roleId', 64);
      roleInProject(roleId);
      const fromActorId = str('fromActorId', 64);
      const issueIds = raw['issueIds'];
      if (!Array.isArray(issueIds) || issueIds.length === 0 || !issueIds.every((i) => typeof i === 'string')) {
        throw new DomainError('invalid_input', 'issueIds must be a non-empty list of issue ids.');
      }
      for (const issueId of issueIds as string[]) {
        const row = this.db.prepare('SELECT project_id, owner_actor_id FROM issues WHERE id = ?').get(issueId) as
          | { project_id: string; owner_actor_id: string }
          | undefined;
        if (!row || row.project_id !== projectId) throw new DomainError('not_found', 'Issue not found in this project.');
        if (row.owner_actor_id !== fromActorId) throw new DomainError('invalid_owner', `Issue ${issueId} is not owned by fromActorId.`);
      }
      return { roleId, fromActorId, issueIds, ...(ttl() !== undefined ? { ttlMinutes: ttl() } : {}) };
    }
    // task.dispatch
    const ownerActorId = str('ownerActorId', 64);
    agentInProject(ownerActorId, 'ownerActorId');
    const reviewerActorId = raw['reviewerActorId'] === undefined ? undefined : str('reviewerActorId', 64);
    if (reviewerActorId !== undefined) {
      // A reviewer may be a person or an agent, but must be an active member of this project.
      const row = this.db.prepare('SELECT project_id, status FROM actors WHERE id = ?').get(reviewerActorId) as { project_id: string; status: string } | undefined;
      if (!row || row.project_id !== projectId || row.status !== 'active') {
        throw new DomainError('invalid_owner', 'reviewerActorId must be an active member of this project.');
      }
    }
    return {
      ownerActorId,
      ...(reviewerActorId !== undefined ? { reviewerActorId } : {}),
      title: str('title', 200),
      goal: str('goal', 4000),
      acceptance: str('acceptance', 4000),
    };
  }

  private activeMember(actorId: string): MemberRow {
    const row = this.db.prepare('SELECT a.id, a.project_id, a.kind, a.status, a.role_id, r.permissions FROM actors a JOIN roles r ON r.id = a.role_id WHERE a.id = ?').get(actorId) as
      | MemberRow
      | undefined;
    if (!row) throw new DomainError('unauthorized', 'Caller is not a known Actor.');
    if (row.status !== 'active') throw new DomainError('actor_disabled', 'The Actor is disabled.');
    return row;
  }

  private loadRow(proposalId: string, projectId: string): ProposalRow {
    const row = this.db.prepare('SELECT * FROM proposals WHERE id = ?').get(proposalId) as ProposalRow | undefined;
    if (!row || row.project_id !== projectId) throw new DomainError('not_found', 'Proposal not found.');
    return row;
  }

  private load(proposalId: string): ProposalRecord {
    return toRecord(this.db.prepare('SELECT * FROM proposals WHERE id = ?').get(proposalId) as unknown as ProposalRow);
  }

  private recordEvent(projectId: string, actorId: string, type: string, payload: Record<string, unknown>, now: string, recipients: string[]): void {
    const event = this.db
      .prepare('INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(projectId, actorId, type, JSON.stringify(payload), now);
    const eventId = Number(event.lastInsertRowid);
    for (const recipient of new Set(recipients)) {
      if (recipient === actorId) continue;
      this.db
        .prepare('INSERT INTO inbox (project_id, recipient_actor_id, event_id, kind, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(projectId, recipient, eventId, type, now);
    }
  }
}

function toRecord(row: ProposalRow): ProposalRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    requestedByActorId: row.requested_by_actor_id,
    status: row.status,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
    decidedByActorId: row.decided_by_actor_id,
    decisionReason: row.decision_reason,
    result: row.result === null ? null : (JSON.parse(row.result) as Record<string, unknown>),
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    claimedAt: row.claimed_at,
  };
}
