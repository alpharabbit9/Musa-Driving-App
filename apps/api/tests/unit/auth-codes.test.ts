import { describe, expect, it } from 'vitest';
import {
  generateOtpCode,
  OTP_PATTERN,
  OtpHasher,
  otpMessage,
} from '../../src/modules/auth/otp-code.js';
import { REFRESH_TOKEN_PATTERN, RefreshTokenHasher } from '../../src/shared/auth/refresh-token.js';

const OTP_SECRET = 'unit_test_otp_hash_secret_0123456789abcd';
const REFRESH_SECRET = 'unit_test_refresh_hash_secret_0123456789';

describe('OTP codes', () => {
  it('are 6 digits, keep leading zeros and vary', () => {
    const codes = Array.from({ length: 200 }, () => generateOtpCode());
    expect(codes.every((code) => OTP_PATTERN.test(code))).toBe(true);
    expect(new Set(codes).size).toBeGreaterThan(190);
  });

  it('hash to 64 hex characters bound to the phone and purpose', () => {
    const hasher = new OtpHasher(OTP_SECRET);
    const stored = hasher.hash('+447700900123', 'SIGN_IN', '042137');
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain('042137');

    expect(hasher.matches(stored, '+447700900123', 'SIGN_IN', '042137')).toBe(true);
    expect(hasher.matches(stored, '+447700900123', 'SIGN_IN', '042138')).toBe(false);
    // The same code for another number never matches (AUTHENTICATION §3).
    expect(hasher.matches(stored, '+447700900124', 'SIGN_IN', '042137')).toBe(false);
    // Another key never matches.
    expect(
      new OtpHasher(`${OTP_SECRET}x`).matches(stored, '+447700900123', 'SIGN_IN', '042137'),
    ).toBe(false);
  });

  it('refuse a short secret', () => {
    expect(() => new OtpHasher('short')).toThrow(/OTP_HASH_SECRET/);
  });

  it('are texted in a plain message with the lifetime', () => {
    expect(otpMessage('042137', 300)).toBe(
      '042137 is your Musa Driving Theory sign-in code. It expires in 5 minutes. Never share this code.',
    );
    expect(otpMessage('042137', 60)).toContain('1 minute.');
  });
});

describe('refresh tokens', () => {
  it('are 256-bit base64url values stored only as an HMAC', () => {
    const hasher = new RefreshTokenHasher(REFRESH_SECRET);
    const { token, hash } = hasher.generate();
    expect(token).toMatch(REFRESH_TOKEN_PATTERN);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hasher.hash(token)).toBe(hash);
    expect(hasher.generate().token).not.toBe(token);
  });

  it('hash differently under another key', () => {
    const { token, hash } = new RefreshTokenHasher(REFRESH_SECRET).generate();
    expect(new RefreshTokenHasher(`${REFRESH_SECRET}x`).hash(token)).not.toBe(hash);
  });
});
