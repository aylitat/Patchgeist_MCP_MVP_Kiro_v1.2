import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withImmediateTransaction } from '../db/database.js';
import { updateWithExpectedVersion } from '../db/versioning.js';
import { DomainError } from '../identity/errors.js';
import { assertExecutionRight } from './assignment.js';

export const ACTIVE_STATUSES = ['open', 'in_progress', 'blocked', 'review'] as const;
export type IssueStatus = 'open' | 'in_progress' | 'blocked' | 'review' | 'done' | 'cancelled';
export type IssueAction = 'accept' | 'block' | 'unblock' | 'submit' | 'approve' | 'reject' | 'cancel';

/**
 * Allowed transitions. `by` names who may perform the action:
 * - owner: the current owner, checked with assignment_version.
 * - approver: the reviewer if one is set, otherwise the creator. Never the owner.
 * - creator: the actor who created the issue.
 */
const RULES: Record<IssueAction, { from: readonly IssueStatus[]; to: IssueStatus; by: 'owner' | 'approver' | 'creator' }> = {
  accept: { from: ['open'], to: 'in_progress', by: 'owner' },
  block: { from: ['in_progress'], to: 'blocked', by: 'owner' },
  unblock: { from: ['blocked'], to: 'in_progress', by: 'owner' },
  submit: { from: ['in_progress'], to: 'review', by: 'owner' },
  approve: { from: ['review'], to: 'done', by: 'approver' },
  reject: { from: ['review'], to: 'in_progress', by: 'approver' },
  cancel: { from: ['open', 'in_progress', 'blocked', 'review'], to: 'cancelled', by: 'creator' },
};

const IDEMPOTENCY_KEY_MAX = 128;

export interface IssueRecord {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly goal: string;
  readonly acceptance: string;
  readonly status: IssueStatus;
  readonly ownerActorId: string;
  readonly reviewerActorId: string | null;
  readonly createdByActorId: string;
  readonly assignmentVersion: number;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface IssueView extends IssueRecord {
  /** Ids of blocking issues that are not yet done. Empty means the issue is not blocked by dependencies. */
  readonly unmetBlockers: readonly string[];
}

interface IssueRow {
  id: string;
  project_id: string;
  title: string;
  goal: string;
  acceptance: string;
  status: IssueStatus;
  owner_actor_id: string;
  reviewer_actor_id: string | null;
  created_by_actor_id: string;
  assignment_version: number;
  version: number;
  created_at: string;
  updated_at: string;
}

interface ActorRow {
  id: string;
  project_id: string;
  kind: string;
  status: string;
}

export class IssueService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /**
   * Creates an issue owned by `ownerActorId`. `actorId` is the already-verified
   * caller. With `idempotencyKey`, a retry with the same payload returns the
   * stored result, and a retry with a different payload is refused.
   */
  createIssue(input: {
    actorId: string;
    ownerActorId: string;
    title: string;
    goal: string;
    acceptance: string;
    reviewerActorId?: string | undefined;
    idempotencyKey?: string | undefined;
  }): IssueRecord {
    const payload = {
      owner: input.ownerActorId,
      reviewer: input.reviewerActorId ?? null,
      title: input.title,
      goal: input.goal,
      acceptance: input.acceptance,
    };
    return this.idempotent(input.actorId, 'issue.create', input.idempotencyKey, payload, () => this.createCore(input));
  }

  /** Reads an issue. Any active Actor in the same project may read it. */
  getIssue(input: { actorId: string; issueId: string }): IssueView {
    this.requireActiveActor(input.actorId, input.issueId);
    const row = this.loadIssue(input.issueId);
    return { ...toRecord(row), unmetBlockers: this.unmetBlockers(input.issueId) };
  }

  /**
   * Applies one lifecycle action. `expectedVersion` is the issue version the
   * caller last saw; a mismatch returns `version_conflict`. Owner actions also
   * need `expectedAssignmentVersion`; a stale value or a non-owner caller is refused.
   */
  transition(input: {
    actorId: string;
    issueId: string;
    action: IssueAction;
    expectedVersion: number;
    expectedAssignmentVersion?: number | undefined;
    idempotencyKey?: string | undefined;
  }): IssueRecord {
    const payload = {
      issue: input.issueId,
      action: input.action,
      version: input.expectedVersion,
      assignment: input.expectedAssignmentVersion ?? null,
    };
    return this.idempotent(input.actorId, 'issue.transition', input.idempotencyKey, payload, () => this.transitionCore(input));
  }

  /**
   * Records that `sourceIssueId` blocks `targetIssueId`. The caller must be the
   * creator or the current owner of the target. A dependency that would close a
   * cycle is refused.
   */
  addDependency(input: {
    actorId: string;
    sourceIssueId: string;
    targetIssueId: string;
    idempotencyKey?: string | undefined;
  }): { sourceIssueId: string; targetIssueId: string; created: boolean } {
    const payload = { source: input.sourceIssueId, target: input.targetIssueId };
    return this.idempotent(input.actorId, 'issue.dependency', input.idempotencyKey, payload, () => this.addDependencyCore(input));
  }

  // ----- core operations: callers must already hold a transaction -----

  private createCore(input: {
    actorId: string;
    ownerActorId: string;
    title: string;
    goal: string;
    acceptance: string;
    reviewerActorId?: string | undefined;
  }): IssueRecord {
    const creator = this.requireActiveActor(input.actorId);
    const owner = this.loadActor(input.ownerActorId);
    if (!owner || owner.project_id !== creator.project_id || owner.kind !== 'agent' || owner.status !== 'active') {
      throw new DomainError('invalid_owner', 'Owner must be an active Actor in this project.');
    }
    if (input.reviewerActorId !== undefined) {
      const reviewer = this.loadActor(input.reviewerActorId);
      if (!reviewer || reviewer.project_id !== creator.project_id || reviewer.status !== 'active') {
        throw new DomainError('invalid_owner', 'Reviewer must be an active Actor in this project.');
      }
      if (input.reviewerActorId === input.ownerActorId) {
        throw new DomainError('scope_denied', 'The owner cannot also be the reviewer.');
      }
    }
    const title = requireText(input.title, 'title', 200);
    const goal = requireText(input.goal, 'goal', 4000);
    const acceptance = requireText(input.acceptance, 'acceptance', 4000);

    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO issues (id, project_id, title, goal, acceptance, status, owner_actor_id, reviewer_actor_id,
                             created_by_actor_id, assignment_version, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, 1, 1, ?, ?)`,
      )
      .run(id, creator.project_id, title, goal, acceptance, input.ownerActorId, input.reviewerActorId ?? null, input.actorId, now, now);

    this.recordEvent(creator.project_id, input.actorId, 'issue.created', { issue_id: id, owner_actor_id: input.ownerActorId }, now, [input.ownerActorId], 'issue.assigned', id);
    return toRecord(this.loadIssue(id));
  }

  private transitionCore(input: {
    actorId: string;
    issueId: string;
    action: IssueAction;
    expectedVersion: number;
    expectedAssignmentVersion?: number | undefined;
  }): IssueRecord {
    const rule = RULES[input.action];
    if (!rule) throw new DomainError('invalid_input', `Unknown action ${String(input.action)}.`);

    this.requireActiveActor(input.actorId, input.issueId);
    const issue = this.loadIssue(input.issueId);
    if (!rule.from.includes(issue.status)) {
      throw new DomainError('invalid_transition', `Cannot ${input.action} an issue that is ${issue.status}.`);
    }

    if (rule.by === 'owner') {
      if (input.expectedAssignmentVersion === undefined) {
        throw new DomainError('invalid_input', 'Owner actions require expectedAssignmentVersion.');
      }
      assertExecutionRight(this.db, input.issueId, input.actorId, input.expectedAssignmentVersion);
    } else if (rule.by === 'approver') {
      const approver = issue.reviewer_actor_id ?? issue.created_by_actor_id;
      if (input.actorId !== approver) {
        throw new DomainError('scope_denied', 'Only the reviewer, or the creator when no reviewer is set, may do this.');
      }
      if (approver === issue.owner_actor_id) {
        throw new DomainError('scope_denied', 'The owner cannot review their own issue.');
      }
    } else if (input.actorId !== issue.created_by_actor_id) {
      throw new DomainError('scope_denied', 'Only the creator may do this.');
    }

    if (input.action === 'accept' && this.unmetBlockers(input.issueId).length > 0) {
      throw new DomainError('invalid_transition', 'Issue is blocked by unfinished dependencies.');
    }

    const now = new Date().toISOString();
    updateWithExpectedVersion(this.db, {
      table: 'issues',
      id: input.issueId,
      expectedVersion: input.expectedVersion,
      set: { status: rule.to, updated_at: now },
    });

    const recipients = rule.by === 'owner' ? [issue.reviewer_actor_id ?? issue.created_by_actor_id] : [issue.owner_actor_id];
    const kind = `issue.${input.action}`;
    this.recordEvent(
      issue.project_id,
      input.actorId,
      kind,
      { issue_id: input.issueId, from: issue.status, to: rule.to },
      now,
      recipients,
      kind,
      input.issueId,
    );

    if (input.action === 'approve') {
      this.notifyDependentsSatisfied(input.issueId, input.actorId, now);
    }
    return toRecord(this.loadIssue(input.issueId));
  }

  private addDependencyCore(input: { actorId: string; sourceIssueId: string; targetIssueId: string }): {
    sourceIssueId: string;
    targetIssueId: string;
    created: boolean;
  } {
    if (input.sourceIssueId === input.targetIssueId) {
      throw new DomainError('invalid_input', 'An issue cannot depend on itself.');
    }
    const source = this.loadIssue(input.sourceIssueId);
    const target = this.loadIssue(input.targetIssueId);
    const actor = this.requireActiveActor(input.actorId, target.id);
    if (source.project_id !== target.project_id || actor.project_id !== target.project_id) {
      throw new DomainError('not_found', 'Issues not found in this project.');
    }
    if (input.actorId !== target.created_by_actor_id && input.actorId !== target.owner_actor_id) {
      throw new DomainError('scope_denied', 'Only the creator or owner of the target may add a dependency on it.');
    }

    const existing = this.db
      .prepare("SELECT 1 AS x FROM issue_relations WHERE source_issue_id = ? AND target_issue_id = ? AND kind = 'blocks'")
      .get(input.sourceIssueId, input.targetIssueId);
    if (existing) {
      return { sourceIssueId: input.sourceIssueId, targetIssueId: input.targetIssueId, created: false };
    }
    if (this.reaches(input.targetIssueId, input.sourceIssueId)) {
      throw new DomainError('dependency_cycle', 'This dependency would create a cycle.');
    }

    const now = new Date().toISOString();
    this.db
      .prepare("INSERT INTO issue_relations (source_issue_id, target_issue_id, kind, created_at) VALUES (?, ?, 'blocks', ?)")
      .run(input.sourceIssueId, input.targetIssueId, now);
    this.recordEvent(
      target.project_id,
      input.actorId,
      'issue.dependency_added',
      { source_issue_id: input.sourceIssueId, target_issue_id: input.targetIssueId },
      now,
      [target.owner_actor_id],
      'issue.dependency_added',
      input.targetIssueId,
    );
    return { sourceIssueId: input.sourceIssueId, targetIssueId: input.targetIssueId, created: true };
  }

  // ----- helpers -----

  /** Dependencies on this issue that are not yet done. */
  private unmetBlockers(issueId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT i.id AS id FROM issue_relations r JOIN issues i ON i.id = r.source_issue_id
         WHERE r.target_issue_id = ? AND r.kind = 'blocks' AND i.status <> 'done'
         ORDER BY i.id`,
      )
      .all(issueId) as { id: string }[];
    return rows.map((row) => row.id);
  }

  /** True when `to` can be reached from `from` by following "blocks" edges forward. */
  private reaches(from: string, to: string): boolean {
    const seen = new Set<string>([from]);
    const stack = [from];
    const next = this.db.prepare("SELECT target_issue_id AS id FROM issue_relations WHERE source_issue_id = ? AND kind = 'blocks'");
    while (stack.length > 0) {
      const node = stack.pop() as string;
      if (node === to) return true;
      for (const row of next.all(node) as { id: string }[]) {
        if (!seen.has(row.id)) {
          seen.add(row.id);
          stack.push(row.id);
        }
      }
    }
    return false;
  }

  private notifyDependentsSatisfied(issueId: string, actorId: string, now: string): void {
    const dependents = this.db
      .prepare("SELECT target_issue_id AS id FROM issue_relations WHERE source_issue_id = ? AND kind = 'blocks'")
      .all(issueId) as { id: string }[];
    for (const { id } of dependents) {
      const dependent = this.loadIssue(id);
      if (dependent.status === 'open' && this.unmetBlockers(id).length === 0) {
        this.recordEvent(
          dependent.project_id,
          actorId,
          'issue.dependency_satisfied',
          { issue_id: id, satisfied_by: issueId },
          now,
          [dependent.owner_actor_id],
          'issue.dependency_satisfied',
          id,
        );
      }
    }
  }

  /** Writes one event and one inbox row per distinct recipient other than the actor. */
  private recordEvent(
    projectId: string,
    actorId: string,
    type: string,
    payload: Record<string, unknown>,
    now: string,
    recipients: readonly string[],
    inboxKind: string,
    issueId: string,
  ): number {
    const event = this.db
      .prepare('INSERT INTO events (project_id, actor_id, type, payload, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(projectId, actorId, type, JSON.stringify(payload), now);
    const eventId = Number(event.lastInsertRowid);
    for (const recipient of new Set(recipients)) {
      if (recipient === actorId) continue;
      this.db
        .prepare(
          `INSERT INTO inbox (project_id, recipient_actor_id, event_id, kind, issue_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(projectId, recipient, eventId, inboxKind, issueId, now);
    }
    return eventId;
  }

  /**
   * Runs `fn` in one transaction. With a key, the first call stores the result
   * and any retry with the same key and payload returns it without repeating the
   * effects. A retry with a different payload is refused.
   */
  private idempotent<T>(actorId: string, tool: string, key: string | undefined, payload: unknown, fn: () => T): T {
    return withImmediateTransaction(this.db, () => {
      if (key === undefined) return fn();
      if (key.length === 0 || key.length > IDEMPOTENCY_KEY_MAX) {
        throw new DomainError('invalid_input', `idempotency key must be 1-${IDEMPOTENCY_KEY_MAX} characters.`);
      }
      const hash = createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
      const prior = this.db
        .prepare('SELECT payload_hash, result_json FROM idempotency_keys WHERE actor_id = ? AND tool = ? AND idem_key = ?')
        .get(actorId, tool, key) as { payload_hash: string; result_json: string } | undefined;
      if (prior) {
        if (prior.payload_hash !== hash) {
          throw new DomainError('idempotency_conflict', 'This idempotency key was used with a different request.');
        }
        return JSON.parse(prior.result_json) as T;
      }
      const result = fn();
      this.db
        .prepare('INSERT INTO idempotency_keys (actor_id, tool, idem_key, payload_hash, result_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(actorId, tool, key, hash, JSON.stringify(result), new Date().toISOString());
      return result;
    });
  }

  private loadActor(actorId: string): ActorRow | undefined {
    return this.db.prepare('SELECT id, project_id, kind, status FROM actors WHERE id = ?').get(actorId) as ActorRow | undefined;
  }

  /** Verifies the caller is an active Actor. When an issue is named, also verifies it is in the same project. */
  private requireActiveActor(actorId: string, issueId?: string): ActorRow {
    const actor = this.loadActor(actorId);
    if (!actor) throw new DomainError('unauthorized', 'Caller is not a known Actor.');
    if (issueId !== undefined) {
      const issue = this.loadIssue(issueId);
      if (issue.project_id !== actor.project_id) throw new DomainError('not_found', 'Issue not found.');
    }
    if (actor.status !== 'active') throw new DomainError('actor_disabled', 'The Actor is disabled.');
    return actor;
  }

  private loadIssue(issueId: string): IssueRow {
    const row = this.db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId) as IssueRow | undefined;
    if (!row) throw new DomainError('not_found', 'Issue not found.');
    return row;
  }
}

function toRecord(row: IssueRow): IssueRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    goal: row.goal,
    acceptance: row.acceptance,
    status: row.status,
    ownerActorId: row.owner_actor_id,
    reviewerActorId: row.reviewer_actor_id,
    createdByActorId: row.created_by_actor_id,
    assignmentVersion: row.assignment_version,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Stable JSON for hashing: keys sorted at the top level, values as given. */
function canonicalJson(value: unknown): string {
  const record = value as Record<string, unknown>;
  const sorted = Object.keys(record)
    .sort()
    .map((key) => [key, record[key]]);
  return JSON.stringify(Object.fromEntries(sorted));
}

function requireText(value: string, field: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw new DomainError('invalid_input', `${field} must be 1-${maxLength} characters.`);
  }
  return trimmed;
}
