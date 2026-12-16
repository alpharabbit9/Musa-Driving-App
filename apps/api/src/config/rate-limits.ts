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
  JOIN_CODE_FAILURE: 'join_code_failure',
  JOIN_BY_CODE: 'join_by_code',
  JOIN_CODE_GUESS: 'join_code_guess',
  WEB_SESSION_REFRESH: 'web_session_refresh',
  REGISTRATION_STATUS: 'registration_status',
  ADMIN: 'admin',
  GENERAL_AUTHENTICATED: 'general_authenticated',
  FILE_UPLOAD: 'file_upload',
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
  // A healthy app refreshes about 4 times an hour (15-minute access tokens), so a class of 150
  // behind one address (a school's Wi-Fi, or a mobile network sharing one) makes 600 an hour. The
  // token can't be guessed; the address limit only stops floods.
  session_refresh: {
    failMode: 'closed',
    rules: [
      { dimensions: ['session'], limit: 30, windowSeconds: HOUR },
      { dimensions: ['ip'], limit: 2000, windowSeconds: HOUR },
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
  // Counts wrong join codes only (ADR-007). Every join attempt already counts against
  // meeting_join; going over these limits records a security event for review.
  join_code_failure: {
    failMode: 'open',
    rules: [
      { dimensions: ['user', 'meeting'], limit: 5, windowSeconds: 15 * MINUTE },
      { dimensions: ['meeting'], limit: 100, windowSeconds: 15 * MINUTE },
    ],
  },
  // Joining with only a code (Phase 13): every attempt, right or wrong. A whole class may tap the
  // same link on one school network at once.
  join_by_code: {
    failMode: 'closed',
    rules: [
      { dimensions: ['user'], limit: 30, windowSeconds: 10 * MINUTE },
      { dimensions: ['ip'], limit: 400, windowSeconds: 10 * MINUTE },
    ],
  },
  // Codes that matched no class. There are 8.5 × 10^11 codes and only approved accounts can try,
  // so this is mostly about noticing someone trying.
  join_code_guess: {
    failMode: 'closed',
    rules: [
      { dimensions: ['user'], limit: 10, windowSeconds: 15 * MINUTE },
      { dimensions: ['ip'], limit: 100, windowSeconds: 15 * MINUTE },
    ],
  },
  // The website asks on every page load, and every open tab asks on its own (its token isn't
  // rotated, ADR-006), so this is looser per session than the app's.
  web_session_refresh: {
    failMode: 'closed',
    rules: [
      { dimensions: ['session'], limit: 120, windowSeconds: HOUR },
      { dimensions: ['ip'], limit: 2000, windowSeconds: HOUR },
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
  // Each photo upload is a signed URL and a stored object (plan.md Phase 8). A person
  // changes their photo rarely; this stops a script filling the bucket.
  file_upload: {
    failMode: 'closed',
    rules: [
      { dimensions: ['user'], limit: 10, windowSeconds: HOUR },
      { dimensions: ['user'], limit: 30, windowSeconds: DAY },
    ],
  },
  general_anonymous: {
    failMode: 'open',
    rules: [{ dimensions: ['ip'], limit: 300, windowSeconds: 5 * MINUTE }],
  },
};
