import { z } from 'zod';

/**
 * Environment configuration, validated at startup (fail fast).
 * Only variables needed by the current phase are required. Later phases add their own
 * (OTP/session secrets in Phase 3, SMS/FCM/R2 in Phases 7-8, LiveKit in Phase 9).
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

const SECRET_NAMES = ['ACCESS_TOKEN_SECRET', 'IDENTIFIER_HASH_SECRET'] as const;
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
  })
  .transform((env) => ({
    ...env,
    API_DOCS_ENABLED: env.NODE_ENV === 'production' ? false : env.API_DOCS_ENABLED,
    LOG_PRETTY: env.NODE_ENV === 'production' ? false : env.LOG_PRETTY,
  }));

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
