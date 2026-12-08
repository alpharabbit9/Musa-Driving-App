import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { defaultRateLimitPolicy, type RateLimitPolicy } from '../../src/config/rate-limits.js';
import { createRedis, type RedisClient } from '../../src/infrastructure/cache/redis.js';
import { RateLimiter } from '../../src/infrastructure/rate-limit/rate-limiter.js';
import { RedisRateLimitStore } from '../../src/infrastructure/rate-limit/stores.js';
import { IdentifierHasher } from '../../src/shared/security/identifier-hash.js';
import { silentLogger } from '../helpers/test-app.js';

const hasher = new IdentifierHasher('test_only_identifier_hash_secret_not_for_real_use');

const policy: RateLimitPolicy = {
  ...defaultRateLimitPolicy,
  otp_verify: {
    failMode: 'closed',
    rules: [
      { dimensions: ['challenge'], limit: 10, windowSeconds: 60 },
      { dimensions: ['ip'], limit: 1000, windowSeconds: 60 },
    ],
  },
  general_anonymous: {
    failMode: 'open',
    rules: [{ dimensions: ['ip'], limit: 2, windowSeconds: 1 }],
  },
};

let redis: RedisClient;
let limiter: RateLimiter;

beforeAll(async () => {
  redis = createRedis(loadEnv().REDIS_URL);
  await redis.connect();
  limiter = new RateLimiter({
    policy,
    store: new RedisRateLimitStore(redis),
    hasher,
    logger: silentLogger,
  });
});

afterAll(async () => {
  await redis.quit();
});

beforeEach(async () => {
  const keys = await redis.keys('rl:*');
  if (keys.length > 0) await redis.del(...keys);
});

describe('Redis rate limiter', () => {
  it('is atomic: 50 simultaneous attempts against a limit of 10 let exactly 10 through', async () => {
    const decisions = await Promise.all(
      Array.from({ length: 50 }, () =>
        limiter.consume('otp_verify', { challenge: 'challenge-1', ip: '203.0.113.7' }),
      ),
    );
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(10);
    expect(decisions.find((decision) => !decision.allowed)?.retryAfterSeconds).toBe(60);
  });

  it('always sets an expiry, and keys contain no raw identifiers', async () => {
    await limiter.consume('otp_verify', { challenge: 'challenge-2', ip: '203.0.113.7' });
    const keys = await redis.keys('rl:*');
    expect(keys).toHaveLength(2);
    for (const key of keys) {
      const ttl = await redis.pttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(60_000);
      expect(key).not.toContain('203.0.113.7');
      expect(key).not.toContain('challenge-2');
    }
  });

  it('opens again when the window ends', async () => {
    const ip = { ip: '198.51.100.20' };
    await limiter.consume('general_anonymous', ip);
    await limiter.consume('general_anonymous', ip);
    expect((await limiter.consume('general_anonymous', ip)).allowed).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect((await limiter.consume('general_anonymous', ip)).allowed).toBe(true);
  });

  it('fails closed with 503 when Redis cannot be reached', async () => {
    const unreachable = createRedis('redis://127.0.0.1:6399', { retryStrategy: () => null });
    const offline = new RateLimiter({
      policy,
      store: new RedisRateLimitStore(unreachable),
      hasher,
      logger: silentLogger,
    });
    await expect(
      offline.consume('otp_verify', { challenge: 'c', ip: '203.0.113.7' }),
    ).rejects.toMatchObject({ status: 503 });
    expect((await offline.consume('general_anonymous', { ip: '203.0.113.7' })).allowed).toBe(true);
    unreachable.disconnect();
  });
});
