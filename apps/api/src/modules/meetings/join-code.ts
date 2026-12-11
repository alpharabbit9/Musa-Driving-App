import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * Meeting join codes (plan.md A2, ADR-007).
 *
 * - 8 characters from an alphabet without look-alikes (no 0/O, 1/I/L), shown as `ABCD-EFGH`.
 *   31^8 ≈ 8.5 × 10^11 values, from a CSPRNG.
 * - Typed in any case, with or without the dash or spaces.
 * - Only HMAC-SHA256(JOIN_CODE_HASH_SECRET, meetingId | code) is stored, so a code can never be
 *   checked against another meeting. The plaintext is returned once and never logged.
 */

export const JOIN_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const JOIN_CODE_LENGTH = 8;

export function generateJoinCode(): string {
  let code = '';
  for (let i = 0; i < JOIN_CODE_LENGTH; i++) {
    code += JOIN_CODE_ALPHABET.charAt(randomInt(0, JOIN_CODE_ALPHABET.length));
  }
  return code;
}

/** `ABCDEFGH` → `ABCD-EFGH`, for people to read and share. */
export function formatJoinCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/**
 * What the person typed, reduced to the 8 code characters, or null if it can't be a code.
 * Spaces, dashes and case are ignored.
 */
export function normalizeJoinCode(input: string): string | null {
  const compact = input.replace(/[\s-]/g, '').toUpperCase();
  if (compact.length !== JOIN_CODE_LENGTH) return null;
  for (const char of compact) {
    if (!JOIN_CODE_ALPHABET.includes(char)) return null;
  }
  return compact;
}

export class JoinCodeHasher {
  constructor(private readonly secret: string) {
    if (secret.length < 32) {
      throw new Error('JOIN_CODE_HASH_SECRET must be at least 32 characters');
    }
  }

  hash(meetingId: string, code: string): string {
    return createHmac('sha256', this.secret).update(`${meetingId}|${code}`).digest('hex');
  }

  /** Constant-time comparison with a stored hash. */
  matches(storedHash: string, meetingId: string, code: string): boolean {
    const expected = Buffer.from(storedHash, 'hex');
    const actual = Buffer.from(this.hash(meetingId, code), 'hex');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
}
