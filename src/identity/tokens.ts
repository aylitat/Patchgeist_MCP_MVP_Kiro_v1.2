import { createHash, randomBytes } from 'node:crypto';

/**
 * Invite codes and session capabilities are 192-bit and 256-bit random values.
 * Only their SHA-256 digests are stored. Because the input is already
 * high-entropy, a fast hash is sufficient and a salted slow hash is not needed.
 */
const INVITE_PREFIX = 'pgi_';
const CAPABILITY_PREFIX = 'pgs_';

export function generateInviteCode(): string {
  return INVITE_PREFIX + randomBytes(24).toString('base64url');
}

export function generateCapability(): string {
  return CAPABILITY_PREFIX + randomBytes(32).toString('base64url');
}

export function digestToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
