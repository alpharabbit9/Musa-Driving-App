import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { OtpPurpose } from '../../generated/prisma/client.js';

/**
 * One-time sign-in codes (ADR-006, AUTHENTICATION §3): 6 digits from a CSPRNG, stored only as
 * HMAC-SHA256(OTP_HASH_SECRET, phone + purpose + code). Binding the phone and purpose into the
 * hash means a code can never be checked against another number or flow.
 */

export const OTP_LENGTH = 6;
export const OTP_PATTERN = /^\d{6}$/;

export function generateOtpCode(): string {
  return randomInt(0, 10 ** OTP_LENGTH)
    .toString()
    .padStart(OTP_LENGTH, '0');
}

export class OtpHasher {
  constructor(private readonly secret: string) {
    if (secret.length < 32) {
      throw new Error('OTP_HASH_SECRET must be at least 32 characters');
    }
  }

  hash(phoneE164: string, purpose: OtpPurpose, code: string): string {
    return createHmac('sha256', this.secret)
      .update(`${phoneE164}|${purpose}|${code}`)
      .digest('hex');
  }

  /** Constant-time comparison with the stored hash. */
  matches(storedHash: string, phoneE164: string, purpose: OtpPurpose, code: string): boolean {
    const expected = Buffer.from(storedHash, 'hex');
    const actual = Buffer.from(this.hash(phoneE164, purpose, code), 'hex');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
}

/**
 * The text message. "code" helps iOS offer it above the keyboard; the app's code field uses the
 * one-time-code autofill hint on both platforms.
 */
export function otpMessage(code: string, ttlSeconds: number): string {
  const minutes = Math.max(1, Math.round(ttlSeconds / 60));
  return (
    `${code} is your Musa Driving Theory sign-in code. ` +
    `It expires in ${minutes} minute${minutes === 1 ? '' : 's'}. Never share this code.`
  );
}
