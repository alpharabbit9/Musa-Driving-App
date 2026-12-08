import type { RequestHandler, Request } from 'express';
import {
  type RateLimitCategory,
  type RateLimitDimension,
  type RateLimitPolicy,
} from '../../config/rate-limits.js';
import { RateLimitedError, ServiceUnavailableError } from '../../shared/errors/app-error.js';
import type { IdentifierHasher } from '../../shared/security/identifier-hash.js';
import type { AppLogger } from '../logger/logger.js';

/**
 * Layered, Redis-backed rate limiting (RATE_LIMITING.md).
 *
 * Each category has several rules (e.g. per phone AND per IP). One request increments every
 * rule's counter in a single atomic step; if any counter is over its limit the request is
 * rejected with 429 and a Retry-After of the longest remaining wait among the exceeded rules.
 *
 * Counters are fixed windows: simple, atomic, and cheap in Redis. Keys look like
 * `rl:otp_request:phone:3600:<hmac>`: the identifier is a keyed hash, so Redis never holds a
 * raw phone number, IP address, token or code (RATE_LIMITING §3).
 */

export interface CounterHit {
  key: string;
  windowMs: number;
}

export interface CounterState {
  count: number;
  /** Milliseconds until this counter's window resets. */
  ttlMs: number;
}

/** Storage for counters. Must increment all keys atomically (Redis: one Lua script). */
export interface RateLimitStore {
  hit(hits: CounterHit[]): Promise<CounterState[]>;
}

export type RateLimitDimensions = Partial<Record<RateLimitDimension, string>>;

export interface RateLimitDecision {
  allowed: boolean;
  /** Seconds to wait before retrying; 0 when allowed. */
  retryAfterSeconds: number;
}

export interface RateLimiterOptions {
  policy: RateLimitPolicy;
  store: RateLimitStore;
  hasher: IdentifierHasher;
  logger: AppLogger;
  /** Max time to wait for Redis before applying the category's fail mode. */
  timeoutMs?: number;
}

export class RateLimiterUnavailableError extends Error {
  constructor(cause: unknown) {
    super('Rate-limit store unavailable', { cause });
    this.name = 'RateLimiterUnavailableError';
  }
}

export class RateLimiter {
  private readonly timeoutMs: number;
  /** When each category last logged a store outage, to avoid one log line per request. */
  private readonly lastOutageLog = new Map<RateLimitCategory, number>();

  constructor(private readonly options: RateLimiterOptions) {
    this.timeoutMs = options.timeoutMs ?? 500;
  }

  /** Builds the counter keys for a request. Throws if a rule's dimension was not supplied. */
  keysFor(category: RateLimitCategory, dimensions: RateLimitDimensions): CounterHit[] {
    const { rules } = this.options.policy[category];
    return rules.map((rule) => {
      const parts = rule.dimensions.map((dimension) => {
        const value = dimensions[dimension];
        if (value === undefined || value === '') {
          // Programming error: the route forgot to pass a dimension. Never skip the rule.
          throw new Error(`Rate limit "${category}" needs the "${dimension}" dimension`);
        }
        return `${dimension}=${value}`;
      });
      const identifier = this.options.hasher.hash('key', parts.join('&')).slice(0, 32);
      return {
        key: `rl:${category}:${rule.dimensions.join('+')}:${rule.windowSeconds}:${identifier}`,
        windowMs: rule.windowSeconds * 1000,
      };
    });
  }

  /**
   * Counts one request and reports whether it is allowed. Applies the category's fail mode if
   * the store is unavailable: `closed` throws 503, `open` allows.
   */
  async consume(
    category: RateLimitCategory,
    dimensions: RateLimitDimensions,
  ): Promise<RateLimitDecision> {
    const hits = this.keysFor(category, dimensions);
    const { rules, failMode } = this.options.policy[category];

    let states: CounterState[];
    try {
      states = await withTimeout(this.options.store.hit(hits), this.timeoutMs);
    } catch (err) {
      this.logOutage(category, failMode, err);
      if (failMode === 'closed') {
        throw new ServiceUnavailableError(
          'This action is temporarily unavailable. Please try again shortly.',
          5,
        );
      }
      return { allowed: true, retryAfterSeconds: 0 };
    }

    let retryAfterMs = 0;
    states.forEach((state, index) => {
      const rule = rules[index];
      if (rule && state.count > rule.limit) {
        retryAfterMs = Math.max(retryAfterMs, state.ttlMs);
      }
    });
    if (retryAfterMs > 0) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /** Like `consume`, but throws `RateLimitedError` (429 + Retry-After) when over the limit. */
  async enforce(category: RateLimitCategory, dimensions: RateLimitDimensions): Promise<void> {
    const decision = await this.consume(category, dimensions);
    if (!decision.allowed) {
      throw new RateLimitedError(decision.retryAfterSeconds);
    }
  }

  private logOutage(category: RateLimitCategory, failMode: string, err: unknown): void {
    const now = Date.now();
    const last = this.lastOutageLog.get(category) ?? 0;
    if (now - last < 30_000) return;
    this.lastOutageLog.set(category, now);
    // Error level so it reaches alerting (Sentry, Phase 8): protection is degraded.
    this.options.logger.error(
      { err: new RateLimiterUnavailableError(err), category, failMode },
      failMode === 'closed'
        ? 'Rate limiter unavailable; rejecting requests in this category'
        : 'Rate limiter unavailable; allowing requests in this category without limits',
    );
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`timed out after ${ms}ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

/** The client IP as Express resolved it (forwarded headers only from trusted proxies). */
export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

/**
 * Express middleware for a category whose dimensions come from the request itself, e.g.
 *   router.post('/refresh', rateLimit(limiter, 'session_refresh', (req) => ({ ip: clientIp(req), session: ... })))
 * Categories keyed by values the route must first validate (a normalised phone number) call
 * `limiter.enforce(...)` from the service instead.
 */
export function rateLimit(
  limiter: RateLimiter,
  category: RateLimitCategory,
  dimensions: (req: Request) => RateLimitDimensions,
): RequestHandler {
  return async (req, _res, next) => {
    await limiter.enforce(category, dimensions(req));
    next();
  };
}
