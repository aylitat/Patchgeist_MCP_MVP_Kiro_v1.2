import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FileAuditSink } from '../audit/audit-log.js';
import { openDatabase } from '../db/database.js';
import { startHttpHost } from '../mcp/http-host.js';

/**
 * Runs the Patchgeist HTTP service: /mcp for agents, /api for the admin UI, and the
 * built UI. Everything listens on loopback only.
 *
 * Environment:
 *   PATCHGEIST_DB_PATH      SQLite file (required)
 *   PATCHGEIST_ADMIN_TOKEN  admin token, at least 24 characters (required for the UI)
 *   PATCHGEIST_PORT         port, default 7820
 *   PATCHGEIST_UI_DIR       built UI, default dist-web next to the project root
 *   PATCHGEIST_AUDIT_LOG    audit file, default next to the database
 */
const dbPath = process.env['PATCHGEIST_DB_PATH'];
if (!dbPath) {
  console.error('PATCHGEIST_DB_PATH is required.');
  process.exit(2);
}
const adminToken = process.env['PATCHGEIST_ADMIN_TOKEN'];
if (adminToken !== undefined && adminToken.length < 24) {
  console.error('PATCHGEIST_ADMIN_TOKEN must be at least 24 characters.');
  process.exit(2);
}
// dist/src/web/serve.js -> project root is three levels up.
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = process.env['PATCHGEIST_UI_DIR'] ?? join(projectRoot, 'dist-web');
const port = Number(process.env['PATCHGEIST_PORT'] ?? 7820);
const auditPath = process.env['PATCHGEIST_AUDIT_LOG'] ?? join(dirname(dbPath), 'audit.jsonl');

const host = await startHttpHost({
  db: openDatabase(dbPath),
  audit: new FileAuditSink(auditPath),
  port,
  ...(adminToken !== undefined ? { adminToken } : {}),
  staticDir: uiDir,
});
console.error(`Patchgeist listening on ${host.baseUrl}`);
console.error(`  agents: ${host.url}`);
console.error(`  admin UI: ${host.baseUrl}/ ${adminToken === undefined ? '(disabled: set PATCHGEIST_ADMIN_TOKEN)' : ''}`);
