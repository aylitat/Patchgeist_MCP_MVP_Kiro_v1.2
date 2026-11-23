import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  originValidationResponse,
  type AuthInfo,
  type McpHttpHandler,
} from '@modelcontextprotocol/server';
import { auditEntry, NO_AUDIT, type AuditSink } from '../audit/audit-log.js';
import { DomainError } from '../identity/errors.js';
import { handleAdminApi } from '../web/admin-api.js';
import { findStaticFile } from '../web/static.js';
import { createServices, type Services } from '../services.js';
import { createPatchgeistServer } from './create-server.js';

export const MCP_PATH = '/mcp';
const API_PREFIX = '/api';
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost'];

export interface HttpHostOptions {
  readonly db: DatabaseSync;
  readonly audit?: AuditSink;
  readonly host?: string;
  readonly port?: number;
  /** Token that unlocks /api for the human admin UI. Without it, /api answers 503. */
  readonly adminToken?: string;
  /** Directory of the built Web UI. Without it, the UI is not served. */
  readonly staticDir?: string;
}

export interface RunningHttpHost {
  readonly url: string;
  readonly baseUrl: string;
  readonly server: Server;
  close(): Promise<void>;
}

/**
 * Serves, on loopback only:
 * - /mcp: the MCP endpoint (Streamable HTTP, stateless SDK handler).
 * - /api/*: the human admin API, which requires the admin token.
 * - everything else: the built Web UI, when a staticDir is given.
 *
 * Host and Origin are validated for every request. For /mcp, an optional
 * Bearer capability is verified here, and an invalid one gets 401 before the MCP
 * handler runs. /api is routed before that check, because its Bearer is the
 * admin token and not an MCP capability.
 */
export async function startHttpHost(options: HttpHostOptions): Promise<RunningHttpHost> {
  const services = createServices(options.db);
  const host = options.host ?? '127.0.0.1';
  const audit = options.audit ?? NO_AUDIT;
  const handler: McpHttpHandler = createMcpHandler(() => createPatchgeistServer(services, { audit, transport: 'http' }));

  const server = createServer((req, res) => {
    void handleRequest(req, res, handler, services, audit, options).catch(() => {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'internal_error' } }));
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, host, () => resolve());
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('HTTP host did not bind to a TCP port.');
  }

  return {
    url: `http://${host}:${address.port}${MCP_PATH}`,
    baseUrl: `http://${host}:${address.port}`,
    server,
    close: async () => {
      await handler.close();
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  handler: McpHttpHandler,
  services: Services,
  audit: AuditSink,
  options: HttpHostOptions,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;

  const webRequest = await toWebRequest(req);
  const hostRejection = hostHeaderValidationResponse(webRequest, LOOPBACK_HOSTS);
  if (hostRejection) return writeWebResponse(res, hostRejection);
  const originRejection = originValidationResponse(webRequest, LOOPBACK_HOSTS);
  if (originRejection) return writeWebResponse(res, originRejection);

  if (path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)) {
    const response = await handleAdminApi(webRequest, url, services, options.adminToken);
    return writeWebResponse(res, response);
  }

  if (path !== MCP_PATH) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return writeJson(res, 404, { error: { code: 'not_found' } });
    const file = options.staticDir ? findStaticFile(options.staticDir, path) : undefined;
    if (!file) return writeJson(res, 404, { error: { code: 'not_found' } });
    res.writeHead(200, { 'content-type': file.contentType, 'cache-control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : file.body);
    return;
  }

  const authInfo = verifyBearer(req, services);
  if (authInfo === 'invalid') {
    audit.record(auditEntry('http', 'http.auth', 'error', { errorCode: 'unauthorized' }));
    return writeJson(res, 401, { error: { code: 'unauthorized' } });
  }

  const response = await handler.fetch(webRequest, authInfo ? { authInfo } : undefined);
  return writeWebResponse(res, response);
}

function verifyBearer(req: IncomingMessage, services: Services): AuthInfo | 'invalid' | undefined {
  const header = req.headers.authorization;
  if (header === undefined) return undefined;
  const match = /^Bearer ([A-Za-z0-9_\-.]+)$/.exec(header);
  if (!match?.[1]) return 'invalid';
  const token = match[1];
  try {
    const actor = services.identity.resolveCapability(token);
    return { token, clientId: actor.actorId, scopes: [] };
  } catch (error) {
    if (error instanceof DomainError) return 'invalid';
    throw error;
  }
}

async function toWebRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else {
      headers.set(name, value);
    }
  }
  const hasBody = chunks.length > 0 && req.method !== 'GET' && req.method !== 'HEAD';
  const init: RequestInit & { duplex?: 'half' } = {
    method: req.method,
    headers,
    body: hasBody ? Buffer.concat(chunks) : undefined,
  };
  return new Request(`http://${req.headers.host ?? '127.0.0.1'}${req.url ?? '/'}`, init);
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function writeWebResponse(res: ServerResponse, response: Response): void {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  res.writeHead(response.status, headers);
  if (response.body === null) {
    res.end();
    return;
  }
  Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
}
