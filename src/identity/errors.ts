/** Stable machine-readable error codes from docs/MCP_CONTRACT.md section 4. */
export type ErrorCode =
  | 'unauthorized'
  | 'session_required'
  | 'session_expired'
  | 'invite_expired'
  | 'invite_used'
  | 'scope_denied'
  | 'actor_disabled'
  | 'invalid_owner'
  | 'stale_assignment'
  | 'version_conflict'
  | 'invalid_transition'
  | 'dependency_cycle'
  | 'idempotency_conflict'
  | 'invalid_input'
  | 'not_found';

export class DomainError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}
