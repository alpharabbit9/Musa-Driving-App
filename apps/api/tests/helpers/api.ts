import type { Express } from 'express';
import request from 'supertest';
import { createApiServices, type ApiEnv, type ApiServices } from '../../src/composition.js';
import { defaultRateLimitPolicy, type RateLimitPolicy } from '../../src/config/rate-limits.js';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import type { AppLogger } from '../../src/infrastructure/logger/logger.js';
import { InMemoryRateLimitStore } from '../../src/infrastructure/rate-limit/stores.js';
import {
  DevMailboxSmsProvider,
  type SmsProvider,
} from '../../src/infrastructure/sms/sms-provider.js';
import type { ObjectStorage } from '../../src/infrastructure/storage/object-storage.js';
import { buildTestApp, silentLogger } from './test-app.js';

/**
 * The real API (every module, real PostgreSQL) with test doubles only at the edges: an
 * in-memory SMS mailbox, an in-memory rate-limit store (fresh per app), a recording outbox
 * publisher and a controllable clock.
 */

export const testApiEnv: ApiEnv = {
  NODE_ENV: 'test',
  ACCESS_TOKEN_SECRET: 'test_only_access_token_secret_not_for_real_use',
  ACCESS_TOKEN_TTL_SECONDS: 900,
  IDENTIFIER_HASH_SECRET: 'test_only_identifier_hash_secret_not_for_real_use',
  REFRESH_TOKEN_HASH_SECRET: 'test_only_refresh_token_hash_secret_not_real',
  REFRESH_TOKEN_TTL_DAYS: 30,
  OTP_HASH_SECRET: 'test_only_otp_hash_secret_not_for_real_use_00',
  JOIN_CODE_HASH_SECRET: 'test_only_join_code_hash_secret_not_for_real_use',
  MEETING_AUTO_END_GRACE_MINUTES: 30,
  OTP_TTL_SECONDS: 300,
  OTP_MAX_ATTEMPTS: 5,
  OTP_RESEND_COOLDOWN_SECONDS: 60,
  SMS_PROVIDER: 'dev_mailbox',
  ALLOW_FICTIONAL_PHONES: true,
  STORAGE_PROVIDER: 'none',
};

export class TestClock {
  private current: Date;
  constructor(start = new Date('2026-12-08T10:00:00.000Z')) {
    this.current = start;
  }
  now = (): Date => new Date(this.current);
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export interface TestApi {
  app: Express;
  services: ApiServices;
  mailbox: DevMailboxSmsProvider;
  clock: TestClock;
  /** Outbox event ids handed to the after-commit publisher. */
  published: string[];
  /** Auto-end jobs the API scheduled: meeting id and when the job would run. */
  autoEnds: { meetingId: string; runAt: Date }[];
}

export function buildApi(
  db: Database,
  options: {
    env?: Partial<ApiEnv>;
    policy?: RateLimitPolicy;
    sms?: SmsProvider;
    logger?: AppLogger;
    /** Object storage for photos; none (photos unavailable) when omitted. */
    fileStorage?: ObjectStorage;
  } = {},
): TestApi {
  const clock = new TestClock();
  const mailbox = new DevMailboxSmsProvider(silentLogger, 50, clock.now);
  const published: string[] = [];
  const autoEnds: { meetingId: string; runAt: Date }[] = [];
  const logger = options.logger ?? silentLogger;
  const services = createApiServices({
    env: { ...testApiEnv, ...options.env },
    db,
    logger,
    outboxPublisher: {
      publish: (ids) => {
        published.push(...ids);
        return Promise.resolve();
      },
    },
    meetingScheduler: {
      scheduleAutoEnd: (meetingId, runAt) => {
        autoEnds.push({ meetingId, runAt });
        return Promise.resolve();
      },
    },
    rateLimitStore: new InMemoryRateLimitStore(() => clock.now().getTime()),
    rateLimitPolicy: options.policy ?? defaultRateLimitPolicy,
    sms: options.sms ?? mailbox,
    now: clock.now,
    ...(options.fileStorage ? { fileStorage: options.fileStorage } : {}),
  });
  return {
    app: buildTestApp({ services, logger }),
    services,
    mailbox,
    clock,
    published,
    autoEnds,
  };
}

/** The 6-digit code in the newest text to `phoneE164`. */
export function lastCode(api: TestApi, phoneE164: string): string {
  const message = api.mailbox.latestFor(phoneE164);
  const code = message ? /\b(\d{6})\b/.exec(message.body)?.[1] : undefined;
  if (!code) throw new Error(`No code was texted to ${phoneE164}`);
  return code;
}

export const ANDROID = { platform: 'ANDROID', model: 'Pixel 8', appVersion: '0.1.0+1' } as const;

export interface SignedIn {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  userId: string;
  body: Record<string, unknown>;
}

/** Requests a code, reads it from the mailbox and verifies it. Returns the raw response. */
export async function verifyFor(api: TestApi, phone: string, device: object = ANDROID) {
  const requested = await request(api.app).post('/api/v1/auth/otp/request').send({ phone });
  if (requested.status !== 200) {
    throw new Error(`OTP request failed: ${requested.status} ${JSON.stringify(requested.body)}`);
  }
  const { challengeId, phoneE164 } = requested.body.data as {
    challengeId: string;
    phoneE164: string;
  };
  return request(api.app)
    .post('/api/v1/auth/otp/verify')
    .send({ challengeId, code: lastCode(api, phoneE164), device });
}

/** Full sign-in that must succeed. Moves the clock past the resend cooldown first. */
export async function signIn(api: TestApi, phone: string): Promise<SignedIn> {
  api.clock.advance(61_000);
  const res = await verifyFor(api, phone);
  if (res.status !== 200) {
    throw new Error(`Sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const data = res.body.data as {
    tokens: { accessToken: string; refreshToken: string };
    me: { user: { id: string }; session: { id: string } };
  };
  return {
    accessToken: data.tokens.accessToken,
    refreshToken: data.tokens.refreshToken,
    sessionId: data.me.session.id,
    userId: data.me.user.id,
    body: res.body.data as Record<string, unknown>,
  };
}

export function bearer(token: string): [string, string] {
  return ['Authorization', `Bearer ${token}`];
}
