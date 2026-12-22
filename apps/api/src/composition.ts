import type { Router } from 'express';
import { defaultRateLimitPolicy, type RateLimitPolicy } from './config/rate-limits.js';
import type { Env } from './config/env.js';
import type { RedisClient } from './infrastructure/cache/redis.js';
import type { Database } from './infrastructure/database/prisma.js';
import type { AppLogger } from './infrastructure/logger/logger.js';
import {
  LiveKitRooms,
  type LiveKitConfig,
  type RoomControl,
  type RoomModeration,
} from './infrastructure/livekit/livekit.js';
import { OutboxWriter, type OutboxPublisher } from './infrastructure/outbox/outbox.js';
import { RateLimiter, type RateLimitStore } from './infrastructure/rate-limit/rate-limiter.js';
import { RedisRateLimitStore } from './infrastructure/rate-limit/stores.js';
import {
  DevMailboxSmsProvider,
  UnconfiguredSmsProvider,
  type SmsProvider,
} from './infrastructure/sms/sms-provider.js';
import { TwilioSmsProvider } from './infrastructure/sms/twilio-sms-provider.js';
import type { ObjectStorage } from './infrastructure/storage/object-storage.js';
import { createBucketStorage, type StorageEnv } from './infrastructure/storage/storage-factory.js';
import { authenticate, protect, type AuthenticateDeps } from './middleware/authenticate.js';
import { AdminNotificationsService } from './modules/admin/admin-notifications.service.js';
import { AdminPrivacyService } from './modules/admin/admin-privacy.service.js';
import { AdminReportsService } from './modules/admin/admin-reports.service.js';
import { AdminSessionsService } from './modules/admin/admin-sessions.service.js';
import { AdminUsersService } from './modules/admin/admin-users.service.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { appVersionRouter, appVersionsFrom } from './modules/app-version/app-version.routes.js';
import type { AppVersions } from './modules/app-version/app-version.schemas.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { OtpHasher } from './modules/auth/otp-code.js';
import { OtpService } from './modules/auth/otp.service.js';
import { SessionService } from './modules/auth/session.service.js';
import { AttendanceEvents } from './modules/attendance/attendance-events.js';
import { attendanceRouter } from './modules/attendance/attendance.routes.js';
import { AttendanceService } from './modules/attendance/attendance.service.js';
import { liveKitWebhookRouter } from './modules/attendance/attendance-webhook.routes.js';
import { groupsRouter, instructorRouter } from './modules/groups/groups.routes.js';
import { RoomGuard } from './modules/meetings/room-guard.js';
import { GroupsService } from './modules/groups/groups.service.js';
import { devRouter } from './modules/dev/dev.routes.js';
import {
  createLiveKitSpike,
  type LiveKitSpike,
} from './modules/livekit-spike/livekit-spike.routes.js';
import { JoinCodeHasher } from './modules/meetings/join-code.js';
import type { MeetingScheduler } from './modules/meetings/meeting-lifecycle.js';
import { meetingsRouter } from './modules/meetings/meetings.routes.js';
import { MeetingsService } from './modules/meetings/meetings.service.js';
import { ModerationService } from './modules/meetings/moderation.service.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { NotificationsService } from './modules/notifications/notifications.service.js';
import { ProfilePhotoService } from './modules/users/profile-photo.service.js';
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
  | 'JOIN_CODE_HASH_SECRET'
  | 'MEETING_AUTO_END_GRACE_MINUTES'
> &
  Partial<
    Pick<
      Env,
      | 'APP_TIMEZONE'
      | 'PUSH_PROVIDER'
      | 'TWILIO_ACCOUNT_SID'
      | 'TWILIO_AUTH_TOKEN'
      | 'TWILIO_MESSAGING_SERVICE_SID'
      | 'TWILIO_FROM'
      | 'DEPLOY_ENV'
      | 'LIVEKIT_URL'
      | 'LIVEKIT_API_KEY'
      | 'LIVEKIT_API_SECRET'
      | 'LIVEKIT_SPIKE_ENABLED'
      | 'WEB_BASE_URL'
      | 'ANDROID_MIN_BUILD'
      | 'ANDROID_UPDATE_URL'
      | 'IOS_MIN_BUILD'
      | 'IOS_UPDATE_URL'
    >
  > &
  StorageEnv;

export interface ApiServicesInput {
  env: ApiEnv;
  db: Database;
  logger: AppLogger;
  /** Redis for rate limiting. Omit only when `rateLimitStore` is given. */
  redis?: RedisClient;
  /** After-commit fast path for outbox events (BullMQ in production). */
  outboxPublisher: OutboxPublisher;
  /** Delayed jobs for meetings (the auto-end safety net). BullMQ in production. */
  meetingScheduler: MeetingScheduler;
  /** Test overrides. */
  rateLimitStore?: RateLimitStore;
  rateLimitPolicy?: RateLimitPolicy;
  sms?: SmsProvider;
  /** Private bucket for profile photos. Built from the S3_* settings when omitted. */
  fileStorage?: ObjectStorage;
  /** Runs class rooms (open, close, host controls). Built from the LIVEKIT_* settings when omitted. */
  liveKitRooms?: RoomControl & RoomModeration;
  now?: () => Date;
}

export interface ApiServices {
  db: Database;
  limiter: RateLimiter;
  authDeps: AuthenticateDeps;
  otp: OtpService;
  sessions: SessionService;
  users: UsersService;
  photos: ProfilePhotoService;
  groups: GroupsService;
  meetings: MeetingsService;
  moderation: ModerationService;
  attendance: AttendanceService;
  notifications: NotificationsService;
  admin: {
    users: AdminUsersService;
    sessions: AdminSessionsService;
    reports: AdminReportsService;
    notifications: AdminNotificationsService;
    privacy: AdminPrivacyService;
  };
  sms: SmsProvider;
  /** Set when SMS_PROVIDER is `dev_mailbox`: the dev SMS route is mounted. */
  devMailbox: DevMailboxSmsProvider | null;
  /** Phase 9 spike: set when LIVEKIT_SPIKE_ENABLED is on (never in production). */
  liveKitSpike: LiveKitSpike | null;
  /** The LiveKit webhook receiver (Phase 11): set whenever LiveKit is configured. */
  liveKitWebhooks: Router | null;
  /** The join website's origin (Phase 13). Undefined: no website, no class links. */
  webOrigin: string | undefined;
  /** The oldest app builds that may still be used. */
  appVersions: AppVersions;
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

  const outbox = new OutboxWriter(input.outboxPublisher, now);
  const fileStorage = input.fileStorage ?? createBucketStorage(env, 'files', now);
  const photos = new ProfilePhotoService({ db, logger, storage: fileStorage, now });

  const authDeps: AuthenticateDeps = {
    tokens: accessTokens,
    sessions: new PrismaSessionLoader(db),
    logger,
    recordSecurityEvent: (event) => securityEvents.record(db, event),
    now,
  };

  const liveKit = liveKitConfig(env);
  // The environment check already refuses the spike in production; this is the second lock.
  const liveKitSpike =
    liveKit && env.LIVEKIT_SPIKE_ENABLED && env.DEPLOY_ENV !== 'production'
      ? createLiveKitSpike({ config: liveKit, db, limiter, protect: protect(authDeps) })
      : null;
  const rooms = liveKit ? (input.liveKitRooms ?? new LiveKitRooms(liveKit)) : undefined;
  const guard = rooms ? new RoomGuard({ db, logger, rooms, now }) : undefined;
  const accessChanged = guard ? { accessChanged: guard.accessChanged } : {};
  const liveKitWebhooks = liveKit
    ? liveKitWebhookRouter({
        config: liveKit,
        db,
        logger,
        securityEvents,
        attendance: new AttendanceEvents({ db, logger, now }),
        ...(guard ? { guard } : {}),
        now,
      })
    : null;

  const timeZone = env.APP_TIMEZONE ?? 'Europe/London';
  const meetings = new MeetingsService({
    db,
    logger,
    outbox,
    scheduler: input.meetingScheduler,
    limiter,
    securityEvents,
    hasher: new JoinCodeHasher(env.JOIN_CODE_HASH_SECRET),
    settings: {
      timeZone,
      autoEndGraceMinutes: env.MEETING_AUTO_END_GRACE_MINUTES,
      webBaseUrl: env.WEB_BASE_URL,
    },
    now,
    ...(liveKit && rooms ? { video: { config: liveKit, rooms } } : {}),
    photos,
  });

  return {
    db,
    limiter,
    authDeps,
    liveKitSpike,
    liveKitWebhooks,
    webOrigin: env.WEB_BASE_URL,
    appVersions: appVersionsFrom(env),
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
      ...accessChanged,
      now,
    }),
    users: new UsersService({ db, logger, photos }),
    photos,
    groups: new GroupsService({ db, logger, outbox, photos, now, ...accessChanged }),
    meetings,
    moderation: new ModerationService({ db, logger, meetings, now, ...(rooms ? { rooms } : {}) }),
    attendance: new AttendanceService({ db, logger, meetings, photos, timeZone, now }),
    notifications: new NotificationsService({ db, logger, now }),
    admin: {
      users: new AdminUsersService({
        db,
        logger,
        outbox,
        settings: { allowFictionalPhones: env.ALLOW_FICTIONAL_PHONES },
        photos,
        ...accessChanged,
        now,
      }),
      sessions: new AdminSessionsService({ db, logger, now, ...accessChanged }),
      reports: new AdminReportsService({ db, now }),
      notifications: new AdminNotificationsService({
        db,
        logger,
        outbox,
        pushProvider: env.PUSH_PROVIDER ?? 'none',
        videoAvailable: liveKit !== null,
        now,
      }),
      privacy: new AdminPrivacyService({
        db,
        logger,
        storage: fileStorage,
        now,
        ...accessChanged,
      }),
    },
  };
}

/** Mounts every business module under /api/v1. */
export function mountApiRoutes(v1: Router, services: ApiServices): void {
  // First: its paths sit beside /users, /meetings and /admin, whose own guards run on every
  // request under them.
  v1.use(
    attendanceRouter({
      attendance: services.attendance,
      limiter: services.limiter,
      protect: protect(services.authDeps),
    }),
  );
  v1.use(
    '/auth',
    authRouter({
      db: services.db,
      otp: services.otp,
      sessions: services.sessions,
      users: services.users,
      privacy: services.admin.privacy,
      limiter: services.limiter,
      authenticate: authenticate(services.authDeps),
      webOrigin: services.webOrigin,
    }),
  );
  v1.use(
    '/users',
    usersRouter({
      users: services.users,
      groups: services.groups,
      photos: services.photos,
      limiter: services.limiter,
      authenticate: authenticate(services.authDeps),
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
  const groupsDeps = {
    groups: services.groups,
    limiter: services.limiter,
    protect: protect(services.authDeps),
  };
  v1.use('/groups', groupsRouter(groupsDeps));
  v1.use('/instructor', instructorRouter(groupsDeps));
  v1.use(
    '/meetings',
    meetingsRouter({
      meetings: services.meetings,
      moderation: services.moderation,
      limiter: services.limiter,
      protect: protect(services.authDeps),
    }),
  );
  v1.use(
    '/notifications',
    notificationsRouter({
      notifications: services.notifications,
      limiter: services.limiter,
      authenticate: authenticate(services.authDeps),
      protect: protect(services.authDeps),
    }),
  );
  v1.use('/app', appVersionRouter(services.appVersions));
  if (services.devMailbox) {
    v1.use('/dev', devRouter({ mailbox: services.devMailbox }));
  }
  if (services.liveKitSpike) {
    v1.use('/dev/livekit', services.liveKitSpike.devRouter);
  }
  if (services.liveKitWebhooks) {
    v1.use('/webhooks/livekit', services.liveKitWebhooks);
  }
}

function liveKitConfig(env: ApiEnv): LiveKitConfig | null {
  if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) return null;
  return { url: env.LIVEKIT_URL, apiKey: env.LIVEKIT_API_KEY, apiSecret: env.LIVEKIT_API_SECRET };
}

function createSmsProvider(env: ApiEnv, logger: AppLogger): SmsProvider {
  if (env.SMS_PROVIDER === 'dev_mailbox' && env.NODE_ENV !== 'production') {
    return new DevMailboxSmsProvider(logger);
  }
  if (env.SMS_PROVIDER === 'twilio' && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) {
    return new TwilioSmsProvider(
      {
        accountSid: env.TWILIO_ACCOUNT_SID,
        authToken: env.TWILIO_AUTH_TOKEN,
        messagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID,
        from: env.TWILIO_FROM,
      },
      logger,
    );
  }
  return new UnconfiguredSmsProvider();
}

function missing(message: string): never {
  throw new Error(message);
}
