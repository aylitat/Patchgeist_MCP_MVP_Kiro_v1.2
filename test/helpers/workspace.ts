import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/db/database.js';
import { IdentityService } from '../../src/identity/identity-service.js';

/** A throwaway SQLite file plus an admin view of it, seeded with one project and two roles. */
export interface TestWorkspace {
  readonly dir: string;
  readonly dbPath: string;
  readonly db: DatabaseSync;
  readonly admin: IdentityService;
  readonly projectId: string;
  readonly backendRoleId: string;
  readonly frontendRoleId: string;
  close(): void;
}

export function createTestWorkspace(): TestWorkspace {
  const dir = mkdtempSync(join(tmpdir(), 'patchgeist-t01-'));
  const dbPath = join(dir, 'patchgeist.sqlite');
  const db = openDatabase(dbPath);
  const admin = new IdentityService(db);
  const projectId = admin.createProject('Patchgeist evidence project');
  const backendRoleId = admin.createRole(projectId, 'Backend', 'Owns the API contract and server implementation.');
  const frontendRoleId = admin.createRole(projectId, 'Frontend', 'Owns the UI and consumes the API contract.');
  return {
    dir,
    dbPath,
    db,
    admin,
    projectId,
    backendRoleId,
    frontendRoleId,
    close() {
      db.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

export interface ToolOutcome {
  readonly isError: boolean;
  /** Parsed structuredContent on success, `{ error: { code, message } }` on a domain error, or the SDK text on a validation error. */
  readonly data: Record<string, unknown>;
  readonly rawText: string;
}

export async function callTool(client: Client, name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const result = await client.callTool({ name, arguments: args });
  const rawText = result.content.map((block) => ('text' in block ? block.text : '')).join('\n');
  const structured = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
  return {
    isError: result.isError === true,
    data: structured ?? { text: rawText },
    rawText,
  };
}

export function errorCodeOf(outcome: ToolOutcome): string | undefined {
  const error = outcome.data['error'] as { code?: string } | undefined;
  return error?.code;
}

export async function connectHttpClient(url: string, name: string, headers?: Record<string, string>): Promise<{ client: Client; transport: StreamableHTTPClientTransport }> {
  const transport = new StreamableHTTPClientTransport(new URL(url), headers ? { requestInit: { headers } } : undefined);
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(transport);
  return { client, transport };
}
