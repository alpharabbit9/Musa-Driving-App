import { Redis, type RedisOptions } from 'ioredis';
import type { ReadinessCheck } from '../health/readiness.js';

export type RedisClient = Redis;

/**
 * General-purpose Redis client (rate limits, short-lived cache).
 * Keys are always namespaced: `rl:*`, `cache:*` (CACHING_STRATEGY §3). BullMQ uses its own
 * connections and the `bull:*` prefix.
 */
export function createRedis(url: string, options: RedisOptions = {}): RedisClient {
  return new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    ...options,
  });
}

export function redisReadinessCheck(redis: RedisClient): ReadinessCheck {
  return {
    name: 'redis',
    check: async () => {
      await redis.ping();
    },
  };
}
