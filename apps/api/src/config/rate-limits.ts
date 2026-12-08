/**
 * Rate-limit policy per endpoint category (RATE_LIMITING §2).
 *
 * These are STARTING values, chosen to stop abuse without blocking a class of students on one
 * school Wi-Fi or a mobile carrier's shared IP. Tune them from real traffic and SMS-provider
 * limits (Phase 8 beta, Phase 12 load tests). Route handlers never hard-code numbers: they name
 * a category and pass its dimensions.
 */

/** What a counter is keyed by. Values are always hashed before they reach Redis. */
export type RateLimitDimension = 'ip' | 'phone' | 'challenge' | 'session' | 'user' | 'meeting';

export interface RateLimitRule {
  /** One counter per distinct combination of these dimension values. */
  dimensions: readonly RateLimitDimension[];
  limit: number;
  windowSeconds: number;
}

export interface RateLimitCategoryConfig {
  rules: readonly RateLimitRule[];
  /**
   * What happens when Redis is unavailable (RATE_LIMITING §6). `closed` rejects with 503 so
   * abuse protection is never silently removed; `open` lets the request through and logs.
   */
  failMode: 'open' | 'closed';
}

export const RateLimitCategory = {
  OTP_REQUEST: 'otp_request',
  OTP_VERIFY: 'otp_verify',
  SESSION_REFRESH: 'session_refresh',
  MEETING_JOIN: 'meeting_join',
  REGISTRATION_STATUS: 'registration_status',
  ADMIN: 'admin',
  GENERAL_AUTHENTICATED: 'general_authenticated',
  GENERAL_ANONYMOUS: 'general_anonymous',
} as const;

export type RateLimitCategory = (typeof RateLimitCategory)[keyof typeof RateLimitCategory];

export type RateLimitPolicy = Record<RateLimitCategory, RateLimitCategoryConfig>;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const defaultRateLimitPolicy: RateLimitPolicy = {
  // Each OTP is a paid SMS (plan.md A7). The per-phone limits also stop someone flooding a
  // victim's phone. The resend cooldown is enforced separately in Phase 3.
  otp_request: {
    failMode: 'closed',
    rules: [
      { dimensions: ['phone'], limit: 5, windowSeconds: HOUR },
      { dimensions: ['phone'], limit: 10, windowSeconds: DAY },
      { dimensions: ['ip'], limit: 30, windowSeconds: HOUR },
    ],
  },
  // A 6-digit code has 1,000,000 values; the challenge also has its own attempt cap in the DB.
  otp_verify: {
    failMode: 'closed',
    rules: [
      { dimensions: ['challenge'], limit: 10, windowSeconds: 15 * MINUTE },
      { dimensions: ['phone'], limit: 15, windowSeconds: HOUR },
      { dimensions: ['ip'], limit: 60, windowSeconds: HOUR },
    ],
  },
  // A healthy app refreshes about 4 times an hour (15-minute access tokens).
  session_refresh: {
    failMode: 'closed',
    rules: [
      { dimensions: ['session'], limit: 30, windowSeconds: HOUR },
      { dimensions: ['ip'], limit: 600, windowSeconds: HOUR },
    ],
  },
  // A whole class (up to ~150 students) may join from one school network at once.
  meeting_join: {
    failMode: 'closed',
    rules: [
      { dimensions: ['user', 'meeting'], limit: 20, windowSeconds: 10 * MINUTE },
      { dimensions: ['user'], limit: 60, windowSeconds: HOUR },
      { dimensions: ['ip'], limit: 400, windowSeconds: 10 * MINUTE },
    ],
  },
  registration_status: {
    failMode: 'open',
    rules: [
      { dimensions: ['session'], limit: 60, windowSeconds: HOUR },
      { dimensions: ['ip'], limit: 600, windowSeconds: HOUR },
    ],
  },
  admin: {
    failMode: 'open',
    rules: [
      { dimensions: ['user'], limit: 300, windowSeconds: 5 * MINUTE },
      { dimensions: ['ip'], limit: 600, windowSeconds: 5 * MINUTE },
    ],
  },
  general_authenticated: {
    failMode: 'open',
    rules: [{ dimensions: ['user'], limit: 600, windowSeconds: 5 * MINUTE }],
  },
  general_anonymous: {
    failMode: 'open',
    rules: [{ dimensions: ['ip'], limit: 300, windowSeconds: 5 * MINUTE }],
  },
};
