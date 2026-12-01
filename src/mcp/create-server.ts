import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { auditEntry, NO_AUDIT, type AuditSink, type Transport } from '../audit/audit-log.js';
import { DomainError } from '../identity/errors.js';
import type { ResolvedActor } from '../identity/identity-service.js';
import type { Services } from '../services.js';
import type { IssueRecord, IssueView } from '../work/issue-service.js';
import { ackInbox, syncActor } from '../work/inbox.js';
import type { MessageRecord, TopicRecord } from '../work/message-service.js';
import { listMembers } from '../work/members.js';

/** Result shape accepted by the SDK for a tool handler; kept explicit so errors stay typed. */
interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface PatchgeistServerOptions {
  readonly audit?: AuditSink;
  readonly transport: Transport;
}

/** Actor and session a tool call acted on, used only for the audit record. */
interface Subject {
  readonly actorId?: string;
  readonly appSessionId?: string;
}

interface Outcome {
  readonly result: ToolResult;
  readonly subject: Subject;
}

const capability = z.string().min(10).max(200).optional();
const idempotencyKey = z.string().min(1).max(128).optional();
const positiveInt = z.number().int().min(1);
const mentionList = z.array(z.string().min(1).max(64)).max(20).optional();
const cursor = z.string().regex(/^\d{0,18}$/).optional();
const pageLimit = z.number().int().min(1).max(100).optional();

const ISSUE_ACTIONS = ['accept', 'block', 'unblock', 'submit', 'approve', 'reject', 'cancel'] as const;

/**
 * Builds a fresh McpServer for one serving unit. The server keeps no record of
 * "who is calling". Every tool resolves the caller from the presented
 * session_capability (or HTTP Bearer) on that call, and it passes only the
 * resolved actor id to the domain services.
 */
export function createPatchgeistServer(services: Services, options: PatchgeistServerOptions): McpServer {
  const server = new McpServer({ name: 'patchgeist', version: '0.0.1' });
  const audit = options.audit ?? NO_AUDIT;
  const transport = options.transport;
  const { identity, issues, messages, proposals, db } = services;

  /** Resolves the caller, runs the body, and records one audit line. */
  const run = (
    tool: string,
    ctx: { http?: { authInfo?: { token?: string } | undefined } | undefined },
    sessionCapability: string | undefined,
    body: (caller: ResolvedActor) => { result: ToolResult; subject?: Subject },
  ): Promise<ToolResult> =>
    {
      let caller: ResolvedActor | undefined;
      return guard(
        audit,
        transport,
        tool,
        () => {
          caller = resolveCaller(identity, sessionCapability, ctx.http?.authInfo?.token);
          const outcome = body(caller);
          return { result: outcome.result, subject: outcome.subject ?? { actorId: caller.actorId, appSessionId: caller.appSessionId } };
        },
        () => (caller ? { actorId: caller.actorId, appSessionId: caller.appSessionId } : undefined),
      );
    };

  // ----- identity -----

  server.registerTool(
    'workspace.join',
    {
      title: 'Join workspace',
      description:
        'Join the workspace with a one-time invitation code. Required: invite_code. Optional: mode (default new; use takeover only with a takeover code), ' +
        'display_name (default: client_label, else a generated name), client_label. ' +
        'Returns session_capability. Pass it as session_capability in every later call from this chat, and never share it with another chat.',
      inputSchema: z
        .object({
          invite_code: z.string().min(10).max(200),
          mode: z.enum(['new', 'takeover']).optional(),
          display_name: z.string().min(1).max(64).optional(),
          client_label: z.string().max(64).optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args, ctx) =>
      guard(audit, transport, 'workspace.join', () => {
        const joined = identity.join({
          inviteCode: args.invite_code,
          mode: args.mode ?? 'new',
          displayName: args.display_name,
          clientLabel: args.client_label,
        });
        return {
          result: ok({
            actor_id: joined.actorId,
            app_session_id: joined.appSessionId,
            project_id: joined.projectId,
            role: joined.role,
            session_capability: joined.sessionCapability,
            session_expires_at: joined.sessionExpiresAt,
            ...(joined.handoffIssues !== undefined
              ? {
                  handoff: {
                    issues: joined.handoffIssues.map((issue) => ({
                      issue_id: issue.issueId,
                      title: issue.title,
                      goal: issue.goal,
                      acceptance: issue.acceptance,
                      status: issue.status,
                      from_actor_id: issue.fromActorId,
                      assignment_version: issue.assignmentVersion,
                    })),
                  },
                }
              : {}),
          }),
          subject: { actorId: joined.actorId, appSessionId: joined.appSessionId },
        };
      }),
  );

  server.registerTool(
    'workspace.whoami',
    {
      title: 'Who am I',
      description:
        'Return the Actor, role and session that the presented session_capability belongs to. ' +
        'Pass session_capability in the arguments, or send it as an HTTP Bearer token if the client supports per-chat headers.',
      inputSchema: z.object({ session_capability: capability }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) =>
      run('workspace.whoami', ctx, args.session_capability, (caller) => ({ result: ok(describeActor(caller)) })),
  );

  server.registerTool(
    'workspace.sync',
    {
      title: 'Sync my work',
      description:
        'Read the caller\'s active issues, unacknowledged inbox items (paged by cursor) and pending response requests. ' +
        'Reading does not acknowledge anything. Use inbox.ack to acknowledge and issue.reply to answer.',
      inputSchema: z.object({ session_capability: capability, cursor, limit: pageLimit }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) =>
      run('workspace.sync', ctx, args.session_capability, (caller) => {
        const sync = syncActor(db, caller.actorId, { cursor: args.cursor, limit: args.limit });
        return {
          result: ok({
            owned_issues: sync.ownedIssues.map((issue) => ({
              issue_id: issue.id,
              title: issue.title,
              status: issue.status,
              assignment_version: issue.assignmentVersion,
              version: issue.version,
            })),
            inbox: {
              items: sync.inbox.items.map((item) => ({
                inbox_id: item.id,
                event_id: item.eventId,
                kind: item.kind,
                issue_id: item.issueId,
                created_at: item.createdAt,
              })),
              next_cursor: sync.inbox.nextCursor,
            },
            pending_responses: sync.pendingResponses.map(messageOut),
          }),
        };
      }),
  );

  server.registerTool(
    'workspace.members',
    {
      title: 'List members',
      description: 'List the Actors in this project with their role and last authenticated time. The last-seen time is not an online status.',
      inputSchema: z.object({ session_capability: capability }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) =>
      run('workspace.members', ctx, args.session_capability, (caller) => ({
        result: ok({
          members: listMembers(db, caller.actorId).map((m) => ({
            actor_id: m.actorId,
            display_name: m.displayName,
            role: m.role,
            status: m.status,
            last_seen_at: m.lastSeenAt,
          })),
        }),
      })),
  );

  // ----- issues -----

  server.registerTool(
    'issue.create',
    {
      title: 'Create issue',
      description:
        'Create an issue that you own. Required: title, goal, acceptance. Optional: owner_actor_id (must be you, or omitted), reviewer_actor_id, idempotency_key. ' +
        'To assign work to another Actor, file a task.dispatch proposal with proposal.request; it is created when an approver approves it. ' +
        'Use idempotency_key so a retry does not create a second issue.',
      inputSchema: z
        .object({
          session_capability: capability,
          owner_actor_id: z.string().min(1).max(64).optional(),
          reviewer_actor_id: z.string().min(1).max(64).optional(),
          title: z.string().min(1).max(200),
          goal: z.string().min(1).max(4000),
          acceptance: z.string().min(1).max(4000),
          idempotency_key: idempotencyKey,
        })
        .strict(),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args, ctx) =>
      run('issue.create', ctx, args.session_capability, (caller) => ({
        result: ok(issueOut(issues.createIssue({
          actorId: caller.actorId,
          ownerActorId: args.owner_actor_id ?? caller.actorId,
          reviewerActorId: args.reviewer_actor_id,
          title: args.title,
          goal: args.goal,
          acceptance: args.acceptance,
          idempotencyKey: args.idempotency_key,
        }))),
      })),
  );

  server.registerTool(
    'issue.get',
    {
      title: 'Get issue',
      description:
        'Read one issue, whether unfinished dependencies still block it, and one page of its thread (oldest first, by cursor). ' +
        'Any active member of the project may read it. Messages keep their original author after a takeover.',
      inputSchema: z
        .object({ session_capability: capability, issue_id: z.string().min(1).max(64), cursor, limit: pageLimit })
        .strict(),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) =>
      run('issue.get', ctx, args.session_capability, (caller) => {
        const view = issues.getIssue({ actorId: caller.actorId, issueId: args.issue_id });
        const thread = messages.readThread({ actorId: caller.actorId, issueId: args.issue_id, cursor: args.cursor, limit: args.limit });
        return {
          result: ok({
            ...issueViewOut(view),
            messages: { items: thread.messages.items.map(messageOut), next_cursor: thread.messages.nextCursor },
          }),
        };
      }),
  );

  server.registerTool(
    'issue.update',
    {
      title: 'Update issue',
      description:
        'Apply one lifecycle action: accept, block, unblock, submit (owner, needs expected_assignment_version); ' +
        'approve or reject (reviewer, or creator if no reviewer); cancel (creator). ' +
        'expected_version must match the issue version you last read. submit moves the issue to review, not done.',
      inputSchema: z
        .object({
          session_capability: capability,
          issue_id: z.string().min(1).max(64),
          action: z.enum(ISSUE_ACTIONS),
          expected_version: positiveInt,
          expected_assignment_version: positiveInt.optional(),
          idempotency_key: idempotencyKey,
        })
        .strict(),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args, ctx) =>
      run('issue.update', ctx, args.session_capability, (caller) => ({
        result: ok(issueOut(issues.transition({
          actorId: caller.actorId,
          issueId: args.issue_id,
          action: args.action,
          expectedVersion: args.expected_version,
          expectedAssignmentVersion: args.expected_assignment_version,
          idempotencyKey: args.idempotency_key,
        }))),
      })),
  );

  server.registerTool(
    'issue.add_dependency',
    {
      title: 'Add dependency',
      description:
        'Declare that source_issue_id blocks target_issue_id. Only the creator or owner of the target may add it. A cycle is refused.',
      inputSchema: z
        .object({
          session_capability: capability,
          source_issue_id: z.string().min(1).max(64),
          target_issue_id: z.string().min(1).max(64),
          idempotency_key: idempotencyKey,
        })
        .strict(),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args, ctx) =>
      run('issue.add_dependency', ctx, args.session_capability, (caller) => {
        const link = issues.addDependency({
          actorId: caller.actorId,
          sourceIssueId: args.source_issue_id,
          targetIssueId: args.target_issue_id,
          idempotencyKey: args.idempotency_key,
        });
        return {
          result: ok({ source_issue_id: link.sourceIssueId, target_issue_id: link.targetIssueId, created: link.created }),
        };
      }),
  );

  server.registerTool(
    'issue.reply',
    {
      title: 'Reply on issue',
      description:
        'Post a message on an issue thread. Mentioned Actors are notified. requires_response asks each mentioned Actor to reply; ' +
        'a reply uses reply_to_message_id, and that reply is what closes the request. An inbox ACK does not.',
      inputSchema: z
        .object({
          session_capability: capability,
          issue_id: z.string().min(1).max(64),
          body: z.string().min(1).max(4000),
          mentions: mentionList,
          requires_response: z.boolean().optional(),
          reply_to_message_id: positiveInt.optional(),
          idempotency_key: idempotencyKey,
        })
        .strict(),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args, ctx) =>
      run('issue.reply', ctx, args.session_capability, (caller) => ({
        result: ok(messageOut(messages.postMessage({
          actorId: caller.actorId,
          issueId: args.issue_id,
          body: args.body,
          mentions: args.mentions,
          requiresResponse: args.requires_response,
          replyToMessageId: args.reply_to_message_id,
          idempotencyKey: args.idempotency_key,
        }))),
      })),
  );

  // ----- inbox -----

  server.registerTool(
    'inbox.ack',
    {
      title: 'Acknowledge inbox',
      description: 'Mark inbox items as seen. This only records that you saw them. It does not accept, approve or answer anything.',
      inputSchema: z.object({ session_capability: capability, inbox_ids: z.array(positiveInt).min(1).max(100) }).strict(),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args, ctx) =>
      run('inbox.ack', ctx, args.session_capability, (caller) => {
        const { acked } = ackInbox(db, caller.actorId, args.inbox_ids);
        return { result: ok({ acked }) };
      }),
  );

  // ----- topics -----

  server.registerTool(
    'topic.create',
    {
      title: 'Create topic',
      description: 'Open a discussion topic, optionally in a named channel.',
      inputSchema: z
        .object({
          session_capability: capability,
          title: z.string().min(1).max(200),
          channel: z.string().min(1).max(60).optional(),
          idempotency_key: idempotencyKey,
        })
        .strict(),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args, ctx) =>
      run('topic.create', ctx, args.session_capability, (caller) => ({
        result: ok(topicOut(messages.createTopic({
          actorId: caller.actorId,
          title: args.title,
          channelName: args.channel,
          idempotencyKey: args.idempotency_key,
        }))),
      })),
  );

  server.registerTool(
    'topic.get',
    {
      title: 'Read topic',
      description: 'Read a topic and its messages, oldest first, one page at a time by cursor.',
      inputSchema: z.object({ session_capability: capability, topic_id: z.string().min(1).max(64), cursor, limit: pageLimit }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) =>
      run('topic.get', ctx, args.session_capability, (caller) => {
        const thread = messages.readThread({ actorId: caller.actorId, topicId: args.topic_id, cursor: args.cursor, limit: args.limit });
        return {
          result: ok({
            topic: thread.topic ? topicOut(thread.topic) : null,
            messages: { items: thread.messages.items.map(messageOut), next_cursor: thread.messages.nextCursor },
          }),
        };
      }),
  );

  server.registerTool(
    'topic.reply',
    {
      title: 'Post to topic',
      description: 'Post a message in a topic. Mentions, requires_response and reply_to_message_id work as they do on issue.reply.',
      inputSchema: z
        .object({
          session_capability: capability,
          topic_id: z.string().min(1).max(64),
          body: z.string().min(1).max(4000),
          mentions: mentionList,
          requires_response: z.boolean().optional(),
          reply_to_message_id: positiveInt.optional(),
          idempotency_key: idempotencyKey,
        })
        .strict(),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args, ctx) =>
      run('topic.reply', ctx, args.session_capability, (caller) => ({
        result: ok(messageOut(messages.postMessage({
          actorId: caller.actorId,
          topicId: args.topic_id,
          body: args.body,
          mentions: args.mentions,
          requiresResponse: args.requires_response,
          replyToMessageId: args.reply_to_message_id,
          idempotencyKey: args.idempotency_key,
        }))),
      })),
  );

  // ----- proposals: request, decide, claim, list -----

  server.registerTool(
    'proposal.request',
    {
      title: 'Request approval',
      description:
        'Ask a decision-maker to approve an action. Nothing happens until someone with approve permission approves it. ' +
        'kind is one of: invite.new (needs role_id), invite.takeover (needs role_id, from_actor_id, issue_ids), ' +
        'task.dispatch (needs owner_actor_id, title, goal, acceptance; reviewer_actor_id optional). ' +
        'Optional for invites: ttl_minutes. Proposals do not expire. Requires propose permission.',
      inputSchema: z
        .object({
          session_capability: capability,
          kind: z.enum(['invite.new', 'invite.takeover', 'task.dispatch']),
          role_id: z.string().min(1).max(64).optional(),
          from_actor_id: z.string().min(1).max(64).optional(),
          issue_ids: z.array(z.string().min(1).max(64)).min(1).max(50).optional(),
          ttl_minutes: z.number().int().min(1).max(10080).optional(),
          owner_actor_id: z.string().min(1).max(64).optional(),
          reviewer_actor_id: z.string().min(1).max(64).optional(),
          title: z.string().min(1).max(200).optional(),
          goal: z.string().min(1).max(4000).optional(),
          acceptance: z.string().min(1).max(4000).optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async (args, ctx) =>
      run('proposal.request', ctx, args.session_capability, (caller) => {
        const payload = proposalPayloadFromArgs(args);
        return { result: ok(proposalOut(proposals.request({ actorId: caller.actorId, kind: args.kind, payload }))) };
      }),
  );

  server.registerTool(
    'proposal.decide',
    {
      title: 'Decide proposal',
      description:
        'Approve or reject a proposal. You must hold approve permission, and you cannot decide your own proposal. ' +
        'Dispatched tasks are created at approval time.',
      inputSchema: z
        .object({
          session_capability: capability,
          proposal_id: z.string().min(1).max(64),
          decision: z.enum(['approve', 'reject']),
          reason: z.string().max(500).optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async (args, ctx) =>
      run('proposal.decide', ctx, args.session_capability, (caller) => ({
        result: ok(proposalOut(proposals.decide({ actorId: caller.actorId, proposalId: args.proposal_id, decision: args.decision, reason: args.reason }))),
      })),
  );

  server.registerTool(
    'proposal.claim',
    {
      title: 'Claim approved invitation',
      description:
        'For an approved invite.new or invite.takeover proposal you filed: create the invitation and receive its code once. ' +
        'Give the code only to the chat that will join. Only the requester may claim, and only once.',
      inputSchema: z.object({ session_capability: capability, proposal_id: z.string().min(1).max(64) }).strict(),
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async (args, ctx) =>
      run('proposal.claim', ctx, args.session_capability, (caller) => {
        const claimed = proposals.claim({ actorId: caller.actorId, proposalId: args.proposal_id });
        return {
          result: ok({
            proposal: proposalOut(claimed.proposal),
            invite_code: claimed.inviteCode,
            expires_at: claimed.expiresAt,
          }),
        };
      }),
  );

  server.registerTool(
    'proposal.list',
    {
      title: 'List proposals',
      description: 'List proposals in your project, oldest first, one page at a time. Approvers see all of them; anyone else sees their own.',
      inputSchema: z.object({ session_capability: capability, cursor, limit: pageLimit }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) =>
      run('proposal.list', ctx, args.session_capability, (caller) => {
        const page = proposals.list({ actorId: caller.actorId, cursor: args.cursor, limit: args.limit });
        return { result: ok({ items: page.items.map(proposalOut), next_cursor: page.nextCursor }) };
      }),
  );

  return server;
}

/**
 * Resolves the caller from either the HTTP Bearer token (verified by the host
 * layer) or the explicit tool argument. Conflicting credentials are refused
 * rather than resolved by precedence.
 */
export function resolveCaller(
  identity: { resolveCapability(token: string | undefined | null): ResolvedActor },
  argumentToken: string | undefined,
  headerToken: string | undefined,
): ResolvedActor {
  if (headerToken !== undefined && argumentToken !== undefined && headerToken !== argumentToken) {
    throw new DomainError('unauthorized', 'Conflicting session credentials in headers and arguments.');
  }
  return identity.resolveCapability(headerToken ?? argumentToken);
}

function describeActor(actor: ResolvedActor): Record<string, unknown> {
  return {
    actor_id: actor.actorId,
    app_session_id: actor.appSessionId,
    project_id: actor.projectId,
    display_name: actor.displayName,
    role: actor.role,
  };
}

function issueOut(issue: IssueRecord): Record<string, unknown> {
  return {
    issue_id: issue.id,
    project_id: issue.projectId,
    title: issue.title,
    goal: issue.goal,
    acceptance: issue.acceptance,
    status: issue.status,
    owner_actor_id: issue.ownerActorId,
    reviewer_actor_id: issue.reviewerActorId,
    created_by_actor_id: issue.createdByActorId,
    assignment_version: issue.assignmentVersion,
    version: issue.version,
    created_at: issue.createdAt,
    updated_at: issue.updatedAt,
  };
}

function issueViewOut(view: IssueView): Record<string, unknown> {
  return { ...issueOut(view), unmet_blockers: [...view.unmetBlockers] };
}

function messageOut(message: MessageRecord): Record<string, unknown> {
  return {
    message_id: message.id,
    author_actor_id: message.authorActorId,
    topic_id: message.topicId,
    issue_id: message.issueId,
    body: message.body,
    mentions: [...message.mentions],
    requires_response: message.requiresResponse,
    reply_to_message_id: message.replyToMessageId,
    created_at: message.createdAt,
  };
}

/** Maps the snake_case tool arguments of proposal.request onto the service payload for each kind. */
function proposalPayloadFromArgs(args: {
  kind: 'invite.new' | 'invite.takeover' | 'task.dispatch';
  role_id?: string | undefined;
  from_actor_id?: string | undefined;
  issue_ids?: string[] | undefined;
  ttl_minutes?: number | undefined;
  owner_actor_id?: string | undefined;
  reviewer_actor_id?: string | undefined;
  title?: string | undefined;
  goal?: string | undefined;
  acceptance?: string | undefined;
}): Record<string, unknown> {
  if (args.kind === 'task.dispatch') {
    return {
      ownerActorId: args.owner_actor_id,
      reviewerActorId: args.reviewer_actor_id,
      title: args.title,
      goal: args.goal,
      acceptance: args.acceptance,
    };
  }
  const base = { roleId: args.role_id, ttlMinutes: args.ttl_minutes };
  if (args.kind === 'invite.takeover') {
    return { ...base, fromActorId: args.from_actor_id, issueIds: args.issue_ids };
  }
  return base;
}

function proposalOut(p: import('../work/proposal-service.js').ProposalRecord): Record<string, unknown> {
  return {
    proposal_id: p.id,
    kind: p.kind,
    status: p.status,
    requested_by_actor_id: p.requestedByActorId,
    decided_by_actor_id: p.decidedByActorId,
    decision_reason: p.decisionReason,
    payload: p.payload,
    result: p.result,
    created_at: p.createdAt,
    decided_at: p.decidedAt,
    claimed_at: p.claimedAt,
  };
}

function topicOut(topic: TopicRecord): Record<string, unknown> {
  return {
    topic_id: topic.id,
    project_id: topic.projectId,
    channel: topic.channelName,
    title: topic.title,
    created_by_actor_id: topic.createdByActorId,
    created_at: topic.createdAt,
  };
}

/** Converts domain errors into isError tool results and records one audit line either way. */
async function guard(
  audit: AuditSink,
  transport: Transport,
  tool: string,
  fn: () => Outcome,
  callerOnError?: () => Subject | undefined,
): Promise<ToolResult> {
  try {
    const outcome = fn();
    audit.record(auditEntry(transport, tool, 'ok', outcome.subject));
    return outcome.result;
  } catch (error) {
    if (error instanceof DomainError) {
      // A refused call still names the caller when the caller was resolved, so the audit trail shows who made it.
      const caller = callerOnError?.();
      audit.record(auditEntry(transport, tool, 'error', { errorCode: error.code, actorId: caller?.actorId, appSessionId: caller?.appSessionId }));
      const body = { error: { code: error.code, message: error.message } };
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(body) }],
        structuredContent: body,
      };
    }
    throw error;
  }
}

function ok(data: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    structuredContent: data,
  };
}
