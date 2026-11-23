import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Transport = 'stdio' | 'http';

/**
 * One audit record per tool call or rejected HTTP request. Never contains invite
 * codes, session capabilities, or tool arguments.
 */
export interface AuditEntry {
  readonly ts: string;
  readonly pid: number;
  readonly ppid: number;
  readonly transport: Transport;
  readonly tool: string;
  readonly outcome: 'ok' | 'error';
  readonly error_code?: string;
  readonly actor_id?: string;
  readonly app_session_id?: string;
}

export interface AuditSink {
  record(entry: AuditEntry): void;
}

export const NO_AUDIT: AuditSink = { record: () => undefined };

/** Appends JSON lines synchronously so each record is on disk before the tool returns. */
export class FileAuditSink implements AuditSink {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
  }

  record(entry: AuditEntry): void {
    appendFileSync(this.path, JSON.stringify(entry) + '\n', 'utf8');
  }
}

/** Builds an entry with process identity filled in. */
export function auditEntry(
  transport: Transport,
  tool: string,
  outcome: 'ok' | 'error',
  details: { errorCode?: string; actorId?: string; appSessionId?: string } = {},
): AuditEntry {
  return {
    ts: new Date().toISOString(),
    pid: process.pid,
    ppid: process.ppid,
    transport,
    tool,
    outcome,
    ...(details.errorCode !== undefined ? { error_code: details.errorCode } : {}),
    ...(details.actorId !== undefined ? { actor_id: details.actorId } : {}),
    ...(details.appSessionId !== undefined ? { app_session_id: details.appSessionId } : {}),
  };
}
