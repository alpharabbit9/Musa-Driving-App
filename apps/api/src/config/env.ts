import { z } from 'zod';

/**
 * Environment configuration, validated at startup (fail fast).
 * Only variables needed by the current phase are required. Later phases add their own
 * (FCM/R2/real SMS in Phases 7-8, LiveKit in Phase 9).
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
] as const;

/**
 * Where OTP text messages go (plan.md A7).
 * - `dev_mailbox`: kept in memory and readable at GET /api/v1/dev/sms. Never in production.
 * - `none`: no provider configured; OTP requests answer 503. The production default until a
 *   real provider is added in Phase 8.
 */
export const SMS_PROVIDERS = ['dev_mailbox', 'none'] as const;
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

    /** Exact origins allowed to call the API from a browser (the website, later). */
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

    /** See SMS_PROVIDERS. Defaults to `dev_mailbox`, or `none` in production. */
    SMS_PROVIDER: z.enum(SMS_PROVIDERS).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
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
      API_DOCS_ENABLED: production ? false : env.API_DOCS_ENABLED,
      LOG_PRETTY: production ? false : env.LOG_PRETTY,
      SMS_PROVIDER: env.SMS_PROVIDER ?? (production ? 'none' : 'dev_mailbox'),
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
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const name = issue.path.join('.') || '(root)';
      return `${name}: ${issue.message}`;
    });
    throw new EnvValidationError(issues);
  }
  return result.data;
}
