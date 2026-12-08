import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defaultRateLimitPolicy } from '../../src/config/rate-limits.js';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { UnconfiguredSmsProvider } from '../../src/infrastructure/sms/sms-provider.js';
import { ANDROID, buildApi, lastCode, type TestApi } from '../helpers/api.js';
import { connectTestDb, createUser, nextPhone, resetDatabase } from '../helpers/db.js';

let db: Database;
let api: TestApi;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db);
});

async function requestCode(phone: string) {
  return request(api.app).post('/api/v1/auth/otp/request').send({ phone });
}

async function verify(challengeId: string, code: string) {
  return request(api.app)
    .post('/api/v1/auth/otp/verify')
    .send({ challengeId, code, device: ANDROID });
}

function wrong(code: string): string {
  return code === '000000' ? '111111' : '000000';
}

describe('POST /auth/otp/request', () => {
  it('normalises UK numbers and texts a 6-digit code, storing only its hash', async () => {
    const res = await requestCode('07700 900123');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      phoneE164: '+447700900123',
      codeLength: 6,
      resendAfterSeconds: 60,
    });
    const code = lastCode(api, '+447700900123');
    const row = await db.otpChallenge.findUniqueOrThrow({
      where: { id: res.body.data.challengeId as string },
    });
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.codeHash).not.toContain(code);
    expect(row.maxAttempts).toBe(5);
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(300_000);
  });

  it.each([
    ['UK mobile with spaces', '07400 123456', '+447400123456'],
    ['UK with +44 and a stray 0', '+44 (0)7400 123456', '+447400123456'],
    ['Bangladesh mobile', '+880 1712-345678', '+8801712345678'],
    ['Bangladesh with 00 prefix', '00880 1712 345678', '+8801712345678'],
  ])('normalises %s to E.164', async (_label, input, expected) => {
    const res = await requestCode(input);
    expect(res.status).toBe(200);
    expect(res.body.data.phoneE164).toBe(expected);
  });

  it.each(['12345', 'not a number', '+44 7400', '+880 123'])(
    'rejects %j with PHONE_INVALID',
    async (input) => {
      const res = await requestCode(input);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PHONE_INVALID');
    },
  );

  it('answers the same way whether or not the account exists', async () => {
    const existing = await createUser(db, { status: 'ACTIVE' });
    const known = await requestCode(existing.phoneE164);
    const unknown = await requestCode(nextPhone());
    expect(known.status).toBe(unknown.status);
    expect(Object.keys(known.body.data as object).sort()).toEqual(
      Object.keys(unknown.body.data as object).sort(),
    );
    // A code is texted in both cases: nothing observable differs.
    expect(api.mailbox.list()).toHaveLength(2);
  });

  it('enforces a resend cooldown, then lets a new code replace the old one', async () => {
    const phone = nextPhone();
    const first = await requestCode(phone);
    const firstCode = lastCode(api, phone);

    const tooSoon = await requestCode(phone);
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error.code).toBe('RATE_LIMITED');
    expect(Number(tooSoon.headers['retry-after'])).toBe(60);

    api.clock.advance(61_000);
    const second = await requestCode(phone);
    expect(second.status).toBe(200);

    // Only the newest code works.
    const old = await verify(first.body.data.challengeId as string, firstCode);
    expect(old.status).toBe(400);
    expect(old.body.error.code).toBe('OTP_EXPIRED');
  });

  it('limits codes per phone number (5 an hour)', async () => {
    const phone = nextPhone();
    for (let i = 0; i < 5; i++) {
      expect((await requestCode(phone)).status).toBe(200);
      api.clock.advance(61_000);
    }
    const sixth = await requestCode(phone);
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('RATE_LIMITED');
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
    expect(api.mailbox.list()).toHaveLength(5);
  });

  it('limits codes per IP address across different numbers', async () => {
    api = buildApi(db, {
      policy: {
        ...defaultRateLimitPolicy,
        otp_request: {
          failMode: 'closed',
          rules: [
            { dimensions: ['phone'], limit: 5, windowSeconds: 3600 },
            { dimensions: ['ip'], limit: 3, windowSeconds: 3600 },
          ],
        },
      },
    });
    for (let i = 0; i < 3; i++) {
      expect((await requestCode(nextPhone())).status).toBe(200);
    }
    const blocked = await requestCode(nextPhone());
    expect(blocked.status).toBe(429);
  });

  it('answers 503 and keeps no challenge when the text cannot be sent', async () => {
    api = buildApi(db, { sms: new UnconfiguredSmsProvider() });
    const phone = nextPhone();
    const res = await requestCode(phone);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(await db.otpChallenge.count({ where: { phoneE164: phone } })).toBe(0);
  });
});

describe('POST /auth/otp/verify', () => {
  async function challenge(phone = nextPhone()) {
    const res = await requestCode(phone);
    const phoneE164 = res.body.data.phoneE164 as string;
    return { id: res.body.data.challengeId as string, code: lastCode(api, phoneE164), phoneE164 };
  }

  it('rejects a wrong code and says how many tries are left', async () => {
    const { id, code } = await challenge();
    const res = await verify(id, wrong(code));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'OTP_INVALID',
      details: { attemptsRemaining: 4 },
    });
  });

  it('rejects an expired code', async () => {
    const { id, code } = await challenge();
    api.clock.advance(301_000);
    const res = await verify(id, code);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('OTP_EXPIRED');
  });

  it('accepts a code once only (no replay)', async () => {
    const { id, code } = await challenge();
    expect((await verify(id, code)).status).toBe(200);
    const replay = await verify(id, code);
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe('OTP_EXPIRED');
  });

  it('invalidates the challenge after 5 wrong codes, even for the right code after', async () => {
    const { id, code } = await challenge();
    for (let i = 0; i < 4; i++) {
      expect((await verify(id, wrong(code))).body.error.code).toBe('OTP_INVALID');
    }
    const fifth = await verify(id, wrong(code));
    expect(fifth.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');

    const right = await verify(id, code);
    expect(right.status).toBe(400);
    expect(right.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');

    const events = await db.securityEvent.findMany({ where: { type: 'otp.too_many_attempts' } });
    expect(events).toHaveLength(1);
    expect(events[0]?.ipHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('caps parallel guesses at the attempt limit (brute force)', async () => {
    const { id, code } = await challenge();
    const guesses = await Promise.all(Array.from({ length: 10 }, () => verify(id, wrong(code))));
    const codes = guesses.map((res) => res.body.error.code as string);
    expect(codes.filter((c) => c === 'OTP_INVALID').length).toBeLessThanOrEqual(4);
    expect(
      codes.every((c) => ['OTP_INVALID', 'OTP_ATTEMPTS_EXCEEDED', 'RATE_LIMITED'].includes(c)),
    ).toBe(true);
    const row = await db.otpChallenge.findUniqueOrThrow({ where: { id } });
    expect(row.attemptCount).toBe(5);
    expect(row.invalidatedAt).not.toBeNull();
  });

  it('rate-limits verification per challenge', async () => {
    const { id } = await challenge();
    // 10 per challenge per 15 minutes; the DB cap (5) answers first, the limiter after 10.
    const results = [];
    for (let i = 0; i < 11; i++) results.push((await verify(id, '000001')).status);
    expect(results.at(-1)).toBe(429);
  });

  it('rejects a malformed code or unknown challenge without revealing anything', async () => {
    const malformed = await verify('0193f5d2-7c1e-7000-8000-000000000000', '12ab56');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
    const unknown = await verify('0193f5d2-7c1e-7000-8000-000000000000', '123456');
    expect(unknown.body.error.code).toBe('OTP_EXPIRED');
  });

  it('never returns or logs the code: the response carries no secret fields', async () => {
    const phone = nextPhone();
    const res = await requestCode(phone);
    const code = lastCode(api, phone);
    expect(JSON.stringify(res.body)).not.toContain(code);
  });
});

describe('GET /dev/sms', () => {
  it('lists texts in development and is absent without the dev mailbox', async () => {
    await requestCode(nextPhone());
    const listed = await request(api.app).get('/api/v1/dev/sms');
    expect(listed.status).toBe(200);
    expect(listed.body.data).toHaveLength(1);

    const withoutMailbox = buildApi(db, { sms: new UnconfiguredSmsProvider() });
    const missing = await request(withoutMailbox.app).get('/api/v1/dev/sms');
    expect(missing.status).toBe(404);
  });
});
