import { describe, expect, it } from 'vitest';
import type { RateLimitPolicy } from '../../src/config/rate-limits.js';
import { defaultRateLimitPolicy } from '../../src/config/rate-limits.js';
import {
  RateLimiter,
  type CounterHit,
  type RateLimitStore,
} from '../../src/infrastructure/rate-limit/rate-limiter.js';
import { InMemoryRateLimitStore } from '../../src/infrastructure/rate-limit/stores.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { IdentifierHasher } from '../../src/shared/security/identifier-hash.js';
import { silentLogger } from '../helpers/test-app.js';

const hasher = new IdentifierHasher('unit_test_identifier_secret_0123456789');

const policy: RateLimitPolicy = {
  ...defaultRateLimitPolicy,
  otp_request: {
    failMode: 'closed',
    rules: [
      { dimensions: ['phone'], limit: 3, windowSeconds: 60 },
      { dimensions: ['ip'], limit: 5, windowSeconds: 600 },
    ],
  },
  general_anonymous: {
    failMode: 'open',
    rules: [{ dimensions: ['ip'], limit: 1, windowSeconds: 60 }],
  },
};

function limiterWith(store: RateLimitStore) {
  return new RateLimiter({ policy, store, hasher, logger: silentLogger });
}

const failingStore: RateLimitStore = {
  hit: () => Promise.reject(new Error('ECONNREFUSED')),
};

describe('RateLimiter', () => {
  it('allows up to the limit, then rejects with the remaining window as Retry-After', async () => {
    let now = 1_000_000;
    const limiter = limiterWith(new InMemoryRateLimitStore(() => now));
    const phone = { phone: '+447700900123', ip: '203.0.113.7' };

    for (let i = 0; i < 3; i++) {
      expect((await limiter.consume('otp_request', phone)).allowed).toBe(true);
    }
    now += 20_000;
    const blocked = await limiter.consume('otp_request', phone);
    expect(blocked).toEqual({ allowed: false, retryAfterSeconds: 40 });

    now += 40_000;
    expect((await limiter.consume('otp_request', phone)).allowed).toBe(true);
  });

  it('applies every rule: a fresh phone is still blocked by a busy IP', async () => {
    const limiter = limiterWith(new InMemoryRateLimitStore());
    const ip = '203.0.113.7';
    for (let i = 0; i < 5; i++) {
      await limiter.consume('otp_request', { phone: `+4477009001${i}0`, ip });
    }
    const decision = await limiter.consume('otp_request', { phone: '+447700900999', ip });
    expect(decision.allowed).toBe(false);
    expect(decision.retryAfterSeconds).toBe(600);
  });

  it('keeps counters separate per identifier', async () => {
    const limiter = limiterWith(new InMemoryRateLimitStore());
    for (let i = 0; i < 3; i++) {
      await limiter.consume('otp_request', { phone: '+447700900001', ip: `198.51.100.${i}` });
    }
    expect(
      (await limiter.consume('otp_request', { phone: '+447700900002', ip: '198.51.100.9' }))
        .allowed,
    ).toBe(true);
  });

  it('never puts a raw phone number or IP address into a key', async () => {
    const store = new InMemoryRateLimitStore();
    await limiterWith(store).consume('otp_request', { phone: '+447700900123', ip: '203.0.113.7' });
    const keys = store.keys().join(' ');
    expect(keys).not.toContain('447700900123');
    expect(keys).not.toContain('203.0.113.7');
    expect(store.keys()).toEqual([
      expect.stringMatching(/^rl:otp_request:phone:60:[a-f0-9]{32}$/),
      expect.stringMatching(/^rl:otp_request:ip:600:[a-f0-9]{32}$/),
    ]);
  });

  it('refuses to run a rule whose dimension the route forgot to pass', async () => {
    const limiter = limiterWith(new InMemoryRateLimitStore());
    await expect(limiter.consume('otp_request', { ip: '203.0.113.7' })).rejects.toThrow(
      /needs the "phone" dimension/,
    );
  });

  it('enforce() throws 429 RATE_LIMITED with Retry-After', async () => {
    const limiter = limiterWith(new InMemoryRateLimitStore());
    await limiter.enforce('general_anonymous', { ip: '203.0.113.7' });
    const err = await limiter
      .enforce('general_anonymous', { ip: '203.0.113.7' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(429);
    expect((err as AppError).code).toBe('RATE_LIMITED');
    expect((err as AppError).headers['Retry-After']).toBe('60');
  });

  it('fails closed for OTP when Redis is down (503, protection never silently removed)', async () => {
    const err = await limiterWith(failingStore)
      .consume('otp_request', { phone: '+447700900123', ip: '203.0.113.7' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(503);
    expect((err as AppError).headers['Retry-After']).toBe('5');
  });

  it('fails open for general traffic when Redis is down', async () => {
    const decision = await limiterWith(failingStore).consume('general_anonymous', {
      ip: '203.0.113.7',
    });
    expect(decision.allowed).toBe(true);
  });

  it('treats a hung store as unavailable after the timeout', async () => {
    const hanging: RateLimitStore = { hit: () => new Promise<never>(() => {}) };
    const limiter = new RateLimiter({
      policy,
      store: hanging,
      hasher,
      logger: silentLogger,
      timeoutMs: 20,
    });
    await expect(
      limiter.consume('otp_request', { phone: '+447700900123', ip: '203.0.113.7' }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('fails closed for sign-in, refresh, join and uploads, open for the rest', () => {
    const closed = Object.entries(defaultRateLimitPolicy)
      .filter(([, config]) => config.failMode === 'closed')
      .map(([category]) => category)
      .sort();
    expect(closed).toEqual([
      'file_upload',
      'join_by_code',
      'join_code_guess',
      'meeting_join',
      'otp_request',
      'otp_verify',
      'session_refresh',
      'web_session_refresh',
    ]);
  });

  it('sends all of a request’s counters to the store in one call (atomic in Redis)', async () => {
    const calls: CounterHit[][] = [];
    const store: RateLimitStore = {
      hit: (hits) => {
        calls.push(hits);
        return Promise.resolve(hits.map(() => ({ count: 1, ttlMs: 1000 })));
      },
    };
    await limiterWith(store).consume('otp_request', { phone: '+447700900123', ip: '203.0.113.7' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.map((hit) => hit.windowMs)).toEqual([60_000, 600_000]);
  });
});
