import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

/**
 * Meeting join codes (plan.md A2, ADR-007).
 *
 * - 8 characters from an alphabet without look-alikes (no 0/O, 1/I/L), shown as `ABCD-EFGH`.
 *   31^8 ≈ 8.5 × 10^11 values, from a CSPRNG.
 * - Typed in any case, with or without the dash or spaces.
 * - Checked against HMAC-SHA256(JOIN_CODE_HASH_SECRET, meetingId | code), so a code can never
 *   open another meeting.
 * - Found by a second keyed hash of the code alone, for links and "join with a code" (Phase 13).
 * - Kept encrypted for its meeting (AES-256-GCM), so the class's hosts can share it again.
 *   Both keys are derived from JOIN_CODE_HASH_SECRET with their own labels.
 * - The plaintext is never stored or logged.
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

/** The shareable link for a code: opens the app where it is installed, the website otherwise. */
export function joinLink(webBaseUrl: string | undefined, code: string): string | null {
  return webBaseUrl ? `${webBaseUrl}/join/${formatJoinCode(code)}` : null;
}

const CIPHER_VERSION = 'v1.';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class JoinCodeHasher {
  private readonly lookupKey: Buffer;
  private readonly cipherKey: Buffer;

  constructor(private readonly secret: string) {
    if (secret.length < 32) {
      throw new Error('JOIN_CODE_HASH_SECRET must be at least 32 characters');
    }
    this.lookupKey = deriveKey(secret, 'musa/join-code/lookup/v1');
    this.cipherKey = deriveKey(secret, 'musa/join-code/cipher/v1');
  }

  /** The same for every meeting, so one indexed read finds the class a code belongs to. */
  lookupHash(code: string): string {
    return createHmac('sha256', this.lookupKey).update(code).digest('hex');
  }

  /** Encrypts a code for one meeting: moved to another meeting's row, it doesn't decrypt. */
  seal(meetingId: string, code: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.cipherKey, iv);
    cipher.setAAD(Buffer.from(meetingId));
    const text = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
    return CIPHER_VERSION + Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64url');
  }

  /** The code, or null if it can't be read (tampered with, or the secret has changed since). */
  unseal(meetingId: string, sealed: string): string | null {
    if (!sealed.startsWith(CIPHER_VERSION)) return null;
    const bytes = Buffer.from(sealed.slice(CIPHER_VERSION.length), 'base64url');
    if (bytes.length <= IV_BYTES + TAG_BYTES) return null;
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.cipherKey,
        bytes.subarray(0, IV_BYTES),
        { authTagLength: TAG_BYTES },
      );
      decipher.setAAD(Buffer.from(meetingId));
      decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const code = Buffer.concat([
        decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)),
        decipher.final(),
      ]).toString('utf8');
      return normalizeJoinCode(code);
    } catch {
      return null;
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

function deriveKey(secret: string, label: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, '', label, 32));
}
