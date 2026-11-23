import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export interface StaticFile {
  readonly body: Buffer;
  readonly contentType: string;
}

/**
 * Looks up a built UI file. Paths are resolved inside `root` only, so a request
 * such as /../package.json cannot escape it. Unknown paths without a file
 * extension fall back to index.html, which lets the client-side router handle them.
 */
export function findStaticFile(root: string, requestPath: string): StaticFile | undefined {
  const base = resolve(root);
  if (!existsSync(base)) return undefined;

  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return undefined;
  }
  const relative = normalize(decoded).replace(/^[/\\]+/, '');
  const candidate = resolve(join(base, relative));
  if (candidate !== base && !candidate.startsWith(base + sep)) return undefined;

  const target = existsSync(candidate) && statSync(candidate).isFile() ? candidate : extname(relative) === '' ? join(base, 'index.html') : undefined;
  if (!target || !existsSync(target) || !statSync(target).isFile()) return undefined;

  return { body: readFileSync(target), contentType: CONTENT_TYPES[extname(target)] ?? 'application/octet-stream' };
}
