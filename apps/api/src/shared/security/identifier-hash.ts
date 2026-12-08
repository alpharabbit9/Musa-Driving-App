import { createHmac } from 'node:crypto';

/**
 * Keyed hash for identifiers that must be compared but never stored or keyed in clear:
 * phone numbers and IP addresses in Redis rate-limit keys, IP addresses in security events
 * (RATE_LIMITING §3, SECURITY §3). A keyed HMAC, unlike a plain SHA-256, cannot be reversed by
 * hashing every possible UK phone number.
 *
 * `kind` separates namespaces, so the same value hashes differently as a phone and as an IP.
 */
export type IdentifierKind = 'phone' | 'ip' | 'user' | 'session' | 'challenge' | 'meeting' | 'key';

export class IdentifierHasher {
  constructor(private readonly secret: string) {
    if (secret.length < 32) {
      throw new Error('IdentifierHasher needs a secret of at least 32 characters');
    }
  }

  /** 64 hex characters (HMAC-SHA256). */
  hash(kind: IdentifierKind, value: string): string {
    return createHmac('sha256', this.secret).update(`${kind}\u0000${value}`).digest('hex');
  }
}
