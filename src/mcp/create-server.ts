import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { auditEntry, NO_AUDIT, type AuditSink, type Transport } from '../audit/audit-log.js';
import { DomainError } from '../identity/errors.js';
import type { IdentityService, ResolvedActor } from '../identity/identity-service.js';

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

/**
 * Builds a fresh McpServer for one serving unit. The server keeps no record of
 * "who is calling": every identity-bearing tool resolves the actor from the
 * presented capability on that call.
 */
export function createPatchgeistServer(identity: IdentityService, options: PatchgeistServerOptions): McpServer {
  const server = new McpServer({ name: 'patchgeist', version: '0.0.1' });
  const audit = options.audit ?? NO_AUDIT;
  const transport = options.transport;

  server.registerTool(
    'workspace.join',
    {
      title: 'Join workspace',
      description:
        'Redeem a one-time invitation code to create a new Actor and session for this chat. ' +
        'Returns session_capability, which must be passed as session_capability to every later workspace call from this chat.',
      inputSchema: z
        .object({
          invite_code: z.string().min(10).max(200),
          mode: z.enum(['new', 'takeover']),
          display_name: z.string().min(1).max(64),
          client_label: z.string().max(64).optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args) =>
      guard(audit, transport, 'workspace.join', () => {
        const joined = identity.join({
          inviteCode: args.invite_code,
          mode: args.mode,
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
      inputSchema: z
        .object({
          session_capability: z.string().min(10).max(200).optional(),
        })
        .strict(),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) =>
      guard(audit, transport, 'workspace.whoami', () => {
        const actor = resolveCaller(identity, args.session_capability, ctx.http?.authInfo?.token);
        return {
          result: ok(describeActor(actor)),
          subject: { actorId: actor.actorId, appSessionId: actor.appSessionId },
        };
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
  identity: IdentityService,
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

interface Outcome {
  readonly result: ToolResult;
  readonly subject: Subject;
}

/** Runs a tool body, converts domain errors to isError results, and writes one audit record. */
async function guard(audit: AuditSink, transport: Transport, tool: string, fn: () => Outcome): Promise<ToolResult> {
  try {
    const outcome = fn();
    audit.record(auditEntry(transport, tool, 'ok', outcome.subject));
    return outcome.result;
  } catch (error) {
    if (error instanceof DomainError) {
      audit.record(auditEntry(transport, tool, 'error', { errorCode: error.code }));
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
