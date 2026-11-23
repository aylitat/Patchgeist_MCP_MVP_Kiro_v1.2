import { dirname, join } from 'node:path';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { FileAuditSink } from '../audit/audit-log.js';
import { openDatabase } from '../db/database.js';
import { IdentityService } from '../identity/identity-service.js';
import { createPatchgeistServer } from './create-server.js';

/**
 * stdio entry point. An IDE that launches the server as a child process gets one
 * process per launch, and every process opens the same SQLite file.
 *
 * stdout carries the MCP protocol, so diagnostics must go to stderr only.
 * Audit records go to a JSON-lines file, not to stdout or stderr.
 */
const dbPath = process.env['PATCHGEIST_DB_PATH'];
if (!dbPath) {
  console.error('PATCHGEIST_DB_PATH is required.');
  process.exit(2);
}
const auditPath = process.env['PATCHGEIST_AUDIT_LOG'] ?? join(dirname(dbPath), 'audit.jsonl');

const identity = new IdentityService(openDatabase(dbPath));
const audit = new FileAuditSink(auditPath);
serveStdio(() => createPatchgeistServer(identity, { audit, transport: 'stdio' }));
