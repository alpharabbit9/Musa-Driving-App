import { z } from 'zod';
import { parseServiceAccount, PUSH_PROVIDERS } from '../infrastructure/push/push-provider.js';

/**
 * Environment configuration, validated at startup (fail fast).
 * Only variables needed by the current phase are required. LiveKit arrives in Phase 9.
 * Every variable is documented, with where to get it, in docs/ENVIRONMENT.md.
 */

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const commaSeparatedList = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

/** Server-side secret: long enough to resist guessing (32+ chars, e.g. `openssl rand -hex 32`). */
const secret = z.string().min(32, 'must be at least 32 characters');

const SECRET_NAMES = [
  'ACCESS_TOKEN_SECRET',
  'IDENTIFIER_HASH_SECRET',
  'REFRESH_TOKEN_HASH_SECRET',
  'OTP_HASH_SECRET',
  'JOIN_CODE_HASH_SECRET',
] as const;

/**
 * Where OTP text messages go (plan.md A7).
 * - `twilio`: Twilio Programmable Messaging (Phase 8); needs the TWILIO_* settings.
 * - `dev_mailbox`: kept in memory and readable at GET /api/v1/dev/sms. Never in production.
 * - `none`: no provider configured; OTP requests answer 503.
 */
export const SMS_PROVIDERS = ['twilio', 'dev_mailbox', 'none'] as const;

/** Where files (profile photos) and database backups go: S3-compatible storage, or none. */
export const STORAGE_PROVIDERS = ['s3', 'none'] as const;

/** Which deployment this is. Tags error reports and names backup files. */
export const DEPLOY_ENVS = ['development', 'test', 'staging', 'production'] as const;
/** Values copied from .env.example / .env.test must never reach production. */
const PLACEHOLDER_SECRET = /local[_-]?only|test[_-]?only|change[_-]?me|example/i;

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    SERVICE_NAME: z.string().min(1).default('musa-api'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Pretty, human-readable logs. Development only. */
    LOG_PRETTY: booleanString.default(false),

    /** Runtime connection. On Neon this is the pooled connection string. */
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** Direct (non-pooled) connection, used by the Prisma CLI for migrations. */
    DIRECT_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),

    /**
     * The join website's address, e.g. https://join.example.org (plan.md Phase 13). Class links
     * start with it, and website sign-in only works from it. Unset: no links and no website.
     */
    WEB_BASE_URL: z.url({ protocol: /^https?$/ }).optional(),
    /** Other exact origins allowed to call the API from a browser. The website isn't needed here. */
    CORS_ALLOWED_ORIGINS: commaSeparatedList,
    /**
     * Number of trusted reverse proxies in front of the API (e.g. 1 for Caddy).
     * 0 means "trust none": client IPs come from the socket, never from forwarded headers.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    /** Maximum JSON request body size. */
    BODY_LIMIT: z.string().default('100kb'),

    /** Serve Swagger UI and the OpenAPI JSON. Always forced off in production. */
    API_DOCS_ENABLED: booleanString.default(true),

    /** Business time zone for display and schedule validation (D7: client is in London). */
    APP_TIMEZONE: z.string().min(1).default('Europe/London'),

    /** HS256 key for access tokens (ADR-006). At least 32 characters of random data. */
    ACCESS_TOKEN_SECRET: secret,
    /** Access-token lifetime. 15 minutes proposed (plan.md A6); approve before release. */
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    /**
     * Key for hashing identifiers (phone numbers, IP addresses) before they are used in
     * rate-limit keys or stored in security events (RATE_LIMITING §3).
     */
    IDENTIFIER_HASH_SECRET: secret,

    /** Key for refresh-token hashes: only HMAC(secret, token) is stored (ADR-006). */
    REFRESH_TOKEN_HASH_SECRET: secret,
    /**
     * Refresh-token lifetime in days, counted from sign-in (30 proposed, plan.md A6). Rotation
     * does not extend it, so everyone signs in again with a code at least this often.
     */
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

    /** Key for OTP hashes: HMAC(secret, phone + purpose + code) (ADR-006). */
    OTP_HASH_SECRET: secret,
    /** How long a code works (5 minutes, ADR-006). */
    OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    /** Wrong codes allowed per challenge before it is invalidated. */
    OTP_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
    /** Minimum wait between two codes for the same phone number. */
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(15).max(600).default(60),

    /** Key for meeting join-code hashes: HMAC(secret, meetingId + code) (ADR-007). */
    JOIN_CODE_HASH_SECRET: secret,
    /**
     * A meeting left LIVE this long after its scheduled end is ended by the worker's safety job
     * (plan.md Phase 6).
     */
    MEETING_AUTO_END_GRACE_MINUTES: z.coerce.number().int().min(5).max(240).default(30),

    /** See DEPLOY_ENVS. Staging and production both run with NODE_ENV=production. */
    DEPLOY_ENV: z.enum(DEPLOY_ENVS).default('development'),

    /**
     * See SMS_PROVIDERS. Defaults to `twilio` in production when TWILIO_ACCOUNT_SID is set,
     * otherwise `none`; `dev_mailbox` elsewhere.
     */
    SMS_PROVIDER: z.enum(SMS_PROVIDERS).optional(),
    /** Twilio Console → Account info. Starts with `AC`. */
    TWILIO_ACCOUNT_SID: z
      .string()
      .regex(/^AC[0-9a-f]{32}$/, 'must look like AC followed by 32 hex characters')
      .optional(),
    /** Twilio Console → Account info → Auth token. A secret. */
    TWILIO_AUTH_TOKEN: z.string().min(16).optional(),
    /** A Messaging Service (`MG…`), which picks a sender per country. Preferred. */
    TWILIO_MESSAGING_SERVICE_SID: z
      .string()
      .regex(/^MG[0-9a-f]{32}$/, 'must look like MG followed by 32 hex characters')
      .optional(),
    /** Or one sender: an E.164 Twilio number or an alphanumeric sender ID (max 11 chars). */
    TWILIO_FROM: z
      .string()
      .regex(/^(\+[1-9]\d{6,14}|[A-Za-z0-9 ]{1,11})$/, 'must be an E.164 number or a sender ID')
      .optional(),

    /** See STORAGE_PROVIDERS. Defaults to `s3` when S3_ENDPOINT is set, otherwise `none`. */
    STORAGE_PROVIDER: z.enum(STORAGE_PROVIDERS).optional(),
    /** R2 (EU buckets): https://<account-id>.eu.r2.cloudflarestorage.com. SeaweedFS locally. */
    S3_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
    /**
     * Only when phones reach storage at a different address from the API (local development:
     * an Android emulator sees the host as 10.0.2.2). Signed URLs use this host. Not for R2.
     */
    S3_PUBLIC_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
    /** `auto` for R2. */
    S3_REGION: z.string().min(1).default('auto'),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    /** A secret. */
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    /** Private bucket for profile photos. */
    S3_FILES_BUCKET: z.string().min(3).max(63).optional(),
    /** Private bucket for database backups (the worker only). */
    S3_BACKUPS_BUCKET: z.string().min(3).max(63).optional(),
    /** SeaweedFS and other local servers need path-style URLs. R2 works either way. */
    S3_FORCE_PATH_STYLE: booleanString.default(false),

    /** Nightly pg_dump to S3_BACKUPS_BUCKET (worker). Off unless set. */
    BACKUP_ENABLED: booleanString.default(false),
    /** Backups older than this are deleted after each new one. */
    BACKUP_RETENTION_DAYS: z.coerce.number().int().min(7).max(365).default(30),

    /** Sentry project → Client keys (DSN). Not a secret, but keep it out of git anyway. */
    SENTRY_DSN: z.url().optional(),
    /** The deployed version (the image's git SHA), so errors are grouped by release. */
    SENTRY_RELEASE: z.string().min(1).max(200).optional(),

    /**
     * Neon compute-usage check (plan.md §3.3): weekly, the worker reads the project's usage
     * and warns at NEON_USAGE_ALERT_PERCENT of NEON_COMPUTE_HOURS_LIMIT. Off without a key.
     */
    NEON_API_KEY: z.string().min(16).optional(),
    NEON_PROJECT_ID: z.string().min(3).optional(),
    /** The plan's monthly compute allowance in CU-hours. Check it on the Neon pricing page. */
    NEON_COMPUTE_HOURS_LIMIT: z.coerce.number().positive().default(100),
    NEON_USAGE_ALERT_PERCENT: z.coerce.number().int().min(10).max(100).default(70),

    /**
     * Where push notifications go (plan.md Phase 7).
     * - `fcm`: Firebase Cloud Messaging; needs FCM_SERVICE_ACCOUNT_JSON.
     * - `log`: logged and marked sent, without the text. Development only.
     * - `none`: pushes are skipped (recorded as SKIPPED). The in-app list still works.
     * Defaults to `log`, or `fcm` in production when a key is set, otherwise `none`.
     */
    PUSH_PROVIDER: z.enum(PUSH_PROVIDERS).optional(),
    /** The Firebase service-account key file (JSON, raw or base64). A secret. */
    FCM_SERVICE_ACCOUNT_JSON: z.string().min(1).optional(),

    /**
     * LiveKit (plan.md Phase 9). The URL is what phones connect to: ws://<host>:7880 for the
     * local `livekit-server --dev`, wss://<project>.livekit.cloud on LiveKit Cloud. The key and
     * secret sign participant tokens and webhooks; the secret never leaves the server.
     */
    LIVEKIT_URL: z.url({ protocol: /^wss?$/ }).optional(),
    LIVEKIT_API_KEY: z.string().min(3).optional(),
    LIVEKIT_API_SECRET: z.string().min(16).optional(),
    /**
     * Phase 9 spike routes (a throwaway token endpoint and the signed webhook receiver).
     * Allowed in development, test and staging; refused in production.
     */
    LIVEKIT_SPIKE_ENABLED: booleanString.default(false),

    /**
     * The oldest app builds that may still be used (the number after + in the app's version).
     * Older apps show only their update screen. Raise one only once the new version can be
     * downloaded by everyone. 1: every build may be used.
     */
    ANDROID_MIN_BUILD: z.coerce.number().int().min(1).default(1),
    IOS_MIN_BUILD: z.coerce.number().int().min(1).default(1),
    /** Where the update screen's button goes: the app's store page. */
    ANDROID_UPDATE_URL: z.url({ protocol: /^https$/ }).optional(),
    IOS_UPDATE_URL: z.url({ protocol: /^https$/ }).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.FCM_SERVICE_ACCOUNT_JSON) {
      try {
        parseServiceAccount(env.FCM_SERVICE_ACCOUNT_JSON);
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['FCM_SERVICE_ACCOUNT_JSON'],
          message: 'must be a Firebase service-account key (JSON or base64 JSON)',
        });
      }
    } else if (env.PUSH_PROVIDER === 'fcm') {
      ctx.addIssue({
        code: 'custom',
        path: ['FCM_SERVICE_ACCOUNT_JSON'],
        message: 'is required when PUSH_PROVIDER is fcm',
      });
    }
    if (env.SMS_PROVIDER === 'twilio' || env.TWILIO_ACCOUNT_SID) {
      if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) {
        ctx.addIssue({
          code: 'custom',
          path: ['TWILIO_AUTH_TOKEN'],
          message: 'TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are both required for twilio',
        });
      }
      if (!env.TWILIO_MESSAGING_SERVICE_SID && !env.TWILIO_FROM) {
        ctx.addIssue({
          code: 'custom',
          path: ['TWILIO_FROM'],
          message: 'set TWILIO_MESSAGING_SERVICE_SID or TWILIO_FROM for twilio',
        });
      }
    }
    const storage = env.STORAGE_PROVIDER ?? (env.S3_ENDPOINT ? 's3' : 'none');
    if (storage === 's3') {
      for (const name of ['S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
        if (!env[name]) {
          ctx.addIssue({ code: 'custom', path: [name], message: 'is required when storage is s3' });
        }
      }
      if (!env.S3_FILES_BUCKET && !env.S3_BACKUPS_BUCKET) {
        ctx.addIssue({
          code: 'custom',
          path: ['S3_FILES_BUCKET'],
          message: 'set S3_FILES_BUCKET and/or S3_BACKUPS_BUCKET when storage is s3',
        });
      }
    }
    if (env.BACKUP_ENABLED && (storage !== 's3' || !env.S3_BACKUPS_BUCKET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_BACKUPS_BUCKET'],
        message: 'BACKUP_ENABLED needs s3 storage and S3_BACKUPS_BUCKET',
      });
    }
    if (env.LIVEKIT_SPIKE_ENABLED) {
      for (const name of ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET'] as const) {
        if (!env[name]) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'is required when LIVEKIT_SPIKE_ENABLED is on',
          });
        }
      }
      if (env.DEPLOY_ENV === 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['LIVEKIT_SPIKE_ENABLED'],
          message: 'the Phase 9 spike routes are not allowed in production',
        });
      }
    }
    if (env.WEB_BASE_URL) {
      const url = new URL(env.WEB_BASE_URL);
      if (url.href !== `${url.origin}/`) {
        ctx.addIssue({
          code: 'custom',
          path: ['WEB_BASE_URL'],
          message: 'must be only the address, like https://join.example.org',
        });
      }
      if (env.NODE_ENV === 'production' && url.protocol !== 'https:') {
        ctx.addIssue({
          code: 'custom',
          path: ['WEB_BASE_URL'],
          message: 'must use https in production',
        });
      }
    }
    if (env.NEON_API_KEY && !env.NEON_PROJECT_ID) {
      ctx.addIssue({
        code: 'custom',
        path: ['NEON_PROJECT_ID'],
        message: 'is required when NEON_API_KEY is set',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    if (env.DEPLOY_ENV === 'development' || env.DEPLOY_ENV === 'test') {
      ctx.addIssue({
        code: 'custom',
        path: ['DEPLOY_ENV'],
        message: 'must be staging or production when NODE_ENV is production',
      });
    }
    if (env.PUSH_PROVIDER === 'log') {
      ctx.addIssue({
        code: 'custom',
        path: ['PUSH_PROVIDER'],
        message: 'log is for development; use fcm or none in production',
      });
    }
    for (const name of SECRET_NAMES) {
      if (PLACEHOLDER_SECRET.test(env[name])) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: 'looks like a development placeholder; use a real secret in production',
        });
      }
    }
    if (env.SMS_PROVIDER === 'dev_mailbox') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'dev_mailbox exposes sign-in codes and is not allowed in production',
      });
    }
  })
  .transform((env) => {
    const production = env.NODE_ENV === 'production';
    return {
      ...env,
      WEB_BASE_URL: env.WEB_BASE_URL ? new URL(env.WEB_BASE_URL).origin : undefined,
      API_DOCS_ENABLED: production ? false : env.API_DOCS_ENABLED,
      LOG_PRETTY: production ? false : env.LOG_PRETTY,
      SMS_PROVIDER:
        env.SMS_PROVIDER ??
        (production ? (env.TWILIO_ACCOUNT_SID ? 'twilio' : 'none') : 'dev_mailbox'),
      STORAGE_PROVIDER: env.STORAGE_PROVIDER ?? (env.S3_ENDPOINT ? 's3' : 'none'),
      PUSH_PROVIDER:
        env.PUSH_PROVIDER ?? (production ? (env.FCM_SERVICE_ACCOUNT_JSON ? 'fcm' : 'none') : 'log'),
      /** Ofcom drama numbers (seed data) can sign in everywhere except production. */
      ALLOW_FICTIONAL_PHONES: !production,
    };
  });

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(
      `Invalid environment configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`,
    );
    this.name = 'EnvValidationError';
  }
}

/**
 * Parses and validates environment variables. Error messages name the variable and the
 * problem but never echo the value, so secrets cannot leak into startup logs.
 */
/**
 * A line like `SENTRY_DSN=` in an env file (the server template has several) sets the variable
 * to an empty string. Treat that as "not set", so leaving an optional service blank turns it
 * off instead of failing validation; required variables still fail as missing.
 */
function withoutBlankValues(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(source).filter(([, value]) => value === undefined || value.trim() !== ''),
  );
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(withoutBlankValues(source));
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const name = issue.path.join('.') || '(root)';
      return `${name}: ${issue.message}`;
    });
    throw new EnvValidationError(issues);
  }
  return result.data;
}
