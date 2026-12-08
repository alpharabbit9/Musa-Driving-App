import type { Router } from 'express';
import { defaultRateLimitPolicy, type RateLimitPolicy } from './config/rate-limits.js';
import type { Env } from './config/env.js';
import type { RedisClient } from './infrastructure/cache/redis.js';
import type { Database } from './infrastructure/database/prisma.js';
import type { AppLogger } from './infrastructure/logger/logger.js';
import { OutboxWriter, type OutboxPublisher } from './infrastructure/outbox/outbox.js';
import { RateLimiter, type RateLimitStore } from './infrastructure/rate-limit/rate-limiter.js';
import { RedisRateLimitStore } from './infrastructure/rate-limit/stores.js';
import {
  DevMailboxSmsProvider,
  UnconfiguredSmsProvider,
  type SmsProvider,
} from './infrastructure/sms/sms-provider.js';
import { authenticate, protect, type AuthenticateDeps } from './middleware/authenticate.js';
import { AdminReportsService } from './modules/admin/admin-reports.service.js';
import { AdminSessionsService } from './modules/admin/admin-sessions.service.js';
import { AdminUsersService } from './modules/admin/admin-users.service.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { OtpHasher } from './modules/auth/otp-code.js';
import { OtpService } from './modules/auth/otp.service.js';
import { SessionService } from './modules/auth/session.service.js';
import { CoursesService } from './modules/courses/courses.service.js';
import { coursesRouter, groupsRouter, instructorRouter } from './modules/courses/courses.routes.js';
import { devRouter } from './modules/dev/dev.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { UsersService } from './modules/users/users.service.js';
import { AccessTokenService } from './shared/auth/access-token.js';
import { RefreshTokenHasher } from './shared/auth/refresh-token.js';
import { PrismaSessionLoader } from './shared/auth/session-loader.js';
import { IdentifierHasher } from './shared/security/identifier-hash.js';
import { SecurityEventWriter } from './shared/security/security-events.js';

/**
 * Composition root: builds the services from configuration once, so modules receive their
 * dependencies instead of constructing them. `server.ts` uses it with real connections; tests
 * use it with test settings and fakes for anything external (SMS, the outbox queue).
 */

export type ApiEnv = Pick<
  Env,
  | 'NODE_ENV'
  | 'ACCESS_TOKEN_SECRET'
  | 'ACCESS_TOKEN_TTL_SECONDS'
  | 'IDENTIFIER_HASH_SECRET'
  | 'REFRESH_TOKEN_HASH_SECRET'
  | 'REFRESH_TOKEN_TTL_DAYS'
  | 'OTP_HASH_SECRET'
  | 'OTP_TTL_SECONDS'
  | 'OTP_MAX_ATTEMPTS'
  | 'OTP_RESEND_COOLDOWN_SECONDS'
  | 'SMS_PROVIDER'
  | 'ALLOW_FICTIONAL_PHONES'
>;

export interface ApiServicesInput {
  env: ApiEnv;
  db: Database;
  logger: AppLogger;
  /** Redis for rate limiting. Omit only when `rateLimitStore` is given. */
  redis?: RedisClient;
  /** After-commit fast path for outbox events (BullMQ in production). */
  outboxPublisher: OutboxPublisher;
  /** Test overrides. */
  rateLimitStore?: RateLimitStore;
  rateLimitPolicy?: RateLimitPolicy;
  sms?: SmsProvider;
  now?: () => Date;
}

export interface ApiServices {
  db: Database;
  limiter: RateLimiter;
  authDeps: AuthenticateDeps;
  otp: OtpService;
  sessions: SessionService;
  users: UsersService;
  courses: CoursesService;
  admin: {
    users: AdminUsersService;
    sessions: AdminSessionsService;
    reports: AdminReportsService;
  };
  sms: SmsProvider;
  /** Set when SMS_PROVIDER is `dev_mailbox`: the dev SMS route is mounted. */
  devMailbox: DevMailboxSmsProvider | null;
}

export function createApiServices(input: ApiServicesInput): ApiServices {
  const { env, db, logger } = input;
  const now = input.now ?? (() => new Date());

  const hasher = new IdentifierHasher(env.IDENTIFIER_HASH_SECRET);
  const store =
    input.rateLimitStore ??
    (input.redis
      ? new RedisRateLimitStore(input.redis)
      : missing('redis or rateLimitStore is required'));
  const limiter = new RateLimiter({
    policy: input.rateLimitPolicy ?? defaultRateLimitPolicy,
    store,
    hasher,
    logger,
  });
  const securityEvents = new SecurityEventWriter(hasher, logger);
  const accessTokens = new AccessTokenService(
    env.ACCESS_TOKEN_SECRET,
    env.ACCESS_TOKEN_TTL_SECONDS,
    now,
  );

  const sms = input.sms ?? createSmsProvider(env, logger);
  if (sms.name === 'none') {
    logger.error('No SMS provider is configured: sign-in codes cannot be sent (plan.md A7)');
  }

  const outbox = new OutboxWriter(input.outboxPublisher);

  const authDeps: AuthenticateDeps = {
    tokens: accessTokens,
    sessions: new PrismaSessionLoader(db),
    logger,
    recordSecurityEvent: (event) => securityEvents.record(db, event),
    now,
  };

  return {
    db,
    limiter,
    authDeps,
    sms,
    devMailbox: sms instanceof DevMailboxSmsProvider ? sms : null,
    otp: new OtpService({
      db,
      logger,
      sms,
      limiter,
      hasher: new OtpHasher(env.OTP_HASH_SECRET),
      securityEvents,
      settings: {
        ttlSeconds: env.OTP_TTL_SECONDS,
        maxAttempts: env.OTP_MAX_ATTEMPTS,
        resendCooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        allowFictionalPhones: env.ALLOW_FICTIONAL_PHONES,
      },
      now,
    }),
    sessions: new SessionService({
      db,
      logger,
      accessTokens,
      refreshTokens: new RefreshTokenHasher(env.REFRESH_TOKEN_HASH_SECRET),
      outbox,
      securityEvents,
      limiter,
      settings: { refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS },
      now,
    }),
    users: new UsersService({ db, logger }),
    courses: new CoursesService({ db, logger, outbox, now }),
    admin: {
      users: new AdminUsersService({
        db,
        logger,
        outbox,
        settings: { allowFictionalPhones: env.ALLOW_FICTIONAL_PHONES },
        now,
      }),
      sessions: new AdminSessionsService({ db, logger, now }),
      reports: new AdminReportsService({ db, now }),
    },
  };
}

/** Mounts every business module under /api/v1. */
export function mountApiRoutes(v1: Router, services: ApiServices): void {
  v1.use(
    '/auth',
    authRouter({
      db: services.db,
      otp: services.otp,
      sessions: services.sessions,
      users: services.users,
      limiter: services.limiter,
      authenticate: authenticate(services.authDeps),
    }),
  );
  v1.use(
    '/users',
    usersRouter({
      users: services.users,
      courses: services.courses,
      limiter: services.limiter,
      protect: protect(services.authDeps),
    }),
  );
  v1.use(
    '/admin',
    adminRouter({
      ...services.admin,
      limiter: services.limiter,
      protect: protect(services.authDeps),
    }),
  );
  const coursesDeps = {
    courses: services.courses,
    limiter: services.limiter,
    protect: protect(services.authDeps),
  };
  v1.use('/courses', coursesRouter(coursesDeps));
  v1.use('/groups', groupsRouter(coursesDeps));
  v1.use('/instructor', instructorRouter(coursesDeps));
  if (services.devMailbox) {
    v1.use('/dev', devRouter({ mailbox: services.devMailbox }));
  }
}

function createSmsProvider(env: ApiEnv, logger: AppLogger): SmsProvider {
  if (env.SMS_PROVIDER === 'dev_mailbox' && env.NODE_ENV !== 'production') {
    return new DevMailboxSmsProvider(logger);
  }
  return new UnconfiguredSmsProvider();
}

function missing(message: string): never {
  throw new Error(message);
}
