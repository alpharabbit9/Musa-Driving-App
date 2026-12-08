import type { RedisClient } from '../cache/redis.js';
import type { CounterHit, CounterState, RateLimitStore } from './rate-limiter.js';

/**
 * Increments every counter and sets its expiry on first use, in one atomic script, so
 * concurrent requests can never both see "under the limit" for the same slot and a counter
 * can never be left without an expiry (RATE_LIMITING §3).
 *
 * KEYS[i]: counter key; ARGV[i]: window in ms. Returns [count1, ttl1, count2, ttl2, ...].
 */
const HIT_SCRIPT = `
local result = {}
for i, key in ipairs(KEYS) do
  local count = redis.call('INCR', key)
  local ttl = redis.call('PTTL', key)
  if count == 1 or ttl < 0 then
    redis.call('PEXPIRE', key, ARGV[i])
    ttl = tonumber(ARGV[i])
  end
  result[#result + 1] = count
  result[#result + 1] = ttl
end
return result
`;

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: RedisClient) {}

  async hit(hits: CounterHit[]): Promise<CounterState[]> {
    if (hits.length === 0) return [];
    const raw = (await this.redis.eval(
      HIT_SCRIPT,
      hits.length,
      ...hits.map((hit) => hit.key),
      ...hits.map((hit) => String(hit.windowMs)),
    )) as number[];
    return hits.map((_, index) => ({
      count: Number(raw[index * 2]),
      ttlMs: Number(raw[index * 2 + 1]),
    }));
  }
}

/** In-process store for unit tests and single-process tools. Not for the API (not shared). */
export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly counters = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  hit(hits: CounterHit[]): Promise<CounterState[]> {
    const now = this.now();
    return Promise.resolve(
      hits.map(({ key, windowMs }) => {
        let counter = this.counters.get(key);
        if (!counter || counter.resetAt <= now) {
          counter = { count: 0, resetAt: now + windowMs };
          this.counters.set(key, counter);
        }
        counter.count += 1;
        return { count: counter.count, ttlMs: counter.resetAt - now };
      }),
    );
  }

  keys(): string[] {
    return [...this.counters.keys()];
  }
}
