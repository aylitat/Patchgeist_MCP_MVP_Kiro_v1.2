const TOKEN_KEY = 'patchgeist.adminToken';

/**
 * Public demo build (GitHub Pages). It has no server, so reads come from a snapshot of
 * real API responses over simulated data, and every write is refused. The flag is set
 * at build time by VITE_DEMO=true (see web/.env.demo). A normal build never enters this path.
 */
export const DEMO = import.meta.env.VITE_DEMO === 'true';
/**
 * A placeholder, not a credential. The demo never checks a token, and this value
 * grants nothing on any server. It is prefilled on the sign-in page so the demo can be
 * entered without typing anything. Never put a real admin token in a public build.
 */
export const DEMO_TOKEN = 'demo-readonly-token';

/**
 * The admin token is kept in sessionStorage for this browser tab only. It is
 * sent as a Bearer header, never as a cookie, so cross-site requests cannot use it.
 */
export function getToken(): string | null {
  if (DEMO) return DEMO_TOKEN;
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  if (DEMO) return;
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  if (DEMO) return;
  sessionStorage.removeItem(TOKEN_KEY);
}

export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let demoSnapshot: Promise<Record<string, unknown>> | null = null;

function loadDemoSnapshot(): Promise<Record<string, unknown>> {
  demoSnapshot ??= fetch(`${import.meta.env.BASE_URL}demo/snapshot.json`).then((response) => {
    if (!response.ok) throw new ApiFailure(response.status, 'demo_snapshot_missing', 'The demo snapshot could not be loaded.');
    return response.json() as Promise<Record<string, unknown>>;
  });
  return demoSnapshot;
}

async function demoApi<T>(method: string, path: string): Promise<T> {
  if (method !== 'GET') {
    throw new ApiFailure(403, 'read_only_demo', 'This public demo is read-only. Run the service locally to make changes.');
  }
  const snapshot = await loadDemoSnapshot();
  if (!(path in snapshot)) {
    throw new ApiFailure(404, 'not_in_demo', 'This view is not part of the demo snapshot.');
  }
  return snapshot[path] as T;
}

export async function api<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<T> {
  if (DEMO) return demoApi<T>(method, path);

  const token = getToken();
  const headers: Record<string, string> = {};
  if (token) headers['authorization'] = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const response = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as unknown) : {};
  if (!response.ok) {
    const error = (parsed as { error?: { code?: string; message?: string } }).error;
    throw new ApiFailure(response.status, error?.code ?? 'http_error', error?.message ?? `Request failed with status ${response.status}.`);
  }
  return parsed as T;
}
