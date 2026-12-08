import { createHmac, randomBytes } from 'node:crypto';

/**
 * Refresh tokens (ADR-006): 256 random bits, sent to the client once. The server keeps only
 * HMAC-SHA256(REFRESH_TOKEN_HASH_SECRET, token), so a database leak does not leak sessions.
 */

const TOKEN_BYTES = 32;
/** 32 bytes in unpadded base64url. */
export const REFRESH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export class RefreshTokenHasher {
  constructor(private readonly secret: string) {
    if (secret.length < 32) {
      throw new Error('REFRESH_TOKEN_HASH_SECRET must be at least 32 characters');
    }
  }

  generate(): { token: string; hash: string } {
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    return { token, hash: this.hash(token) };
  }

  /** 64 hex characters, matching `sessions.refresh_token_hash`. */
  hash(token: string): string {
    return createHmac('sha256', this.secret).update(token).digest('hex');
  }
}
