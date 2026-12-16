import { generateKeyPairSync } from 'node:crypto';
import { decodeJwt } from 'jose';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import {
  createPushProvider,
  FcmPushProvider,
  parseServiceAccount,
} from '../../src/infrastructure/push/push-provider.js';
import {
  CATEGORY_OF,
  content,
  NotificationType,
  ukRelativeDay,
} from '../../src/modules/notifications/notification-content.js';
import { planReminders } from '../../src/modules/notifications/reminders.js';
import {
  PLATFORM_SETTING_DEFAULTS,
  reminderOffsetsSchema,
} from '../../src/shared/settings/platform-settings.js';
import { silentLogger } from '../helpers/test-app.js';

/** plan.md Phase 7: push provider, notification wording, reminder planning, settings rules. */

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const account = {
  project_id: 'musa-test',
  client_email: 'push@musa-test.iam.gserviceaccount.com',
  private_key: privateKey,
};

const baseEnv = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  ACCESS_TOKEN_SECRET: 'a'.repeat(32),
  IDENTIFIER_HASH_SECRET: 'b'.repeat(32),
  REFRESH_TOKEN_HASH_SECRET: 'c'.repeat(32),
  OTP_HASH_SECRET: 'd'.repeat(32),
  JOIN_CODE_HASH_SECRET: 'e'.repeat(32),
};

function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift() ?? { status: 500, body: {} };
    return Promise.resolve(
      new Response(JSON.stringify(next.body), {
        status: next.status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const message = {
  token: 'device-token',
  title: 'Class reminder: Road signs',
  body: 'Today at 18:00 (UK time) · Evenings',
  data: { type: 'meeting.reminder', meetingId: 'm1' },
  collapseKey: 'meeting.reminder-m1',
};

describe('FCM push provider', () => {
  it('signs a service-account grant once and reuses the access token', async () => {
    const { impl, calls } = fakeFetch([
      { status: 200, body: { access_token: 'oauth-1', expires_in: 3600 } },
      { status: 200, body: { name: 'projects/musa-test/messages/1' } },
      { status: 200, body: { name: 'projects/musa-test/messages/2' } },
    ]);
    const fcm = new FcmPushProvider(account, silentLogger, impl, () => 1_800_000_000_000);
    expect(await fcm.send(message)).toEqual({
      ok: true,
      messageId: 'projects/musa-test/messages/1',
    });
    expect(await fcm.send(message)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(3); // one token request, two sends

    const grant = new URLSearchParams(calls[0]?.init.body as string);
    expect(grant.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const claims = decodeJwt(grant.get('assertion') ?? '');
    expect(claims).toMatchObject({
      iss: account.client_email,
      aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
    });

    expect(calls[1]?.url).toBe('https://fcm.googleapis.com/v1/projects/musa-test/messages:send');
    const sent = JSON.parse(calls[1]?.init.body as string) as { message: Record<string, unknown> };
    expect(sent.message).toMatchObject({
      token: 'device-token',
      data: { ...message.data, title: message.title, body: message.body },
      android: { priority: 'HIGH', collapse_key: 'meeting.reminder-m1' },
      apns: { payload: { aps: { alert: { title: message.title, body: message.body } } } },
    });
    // With a notification block Android would draw a plain one itself, not the app's class card.
    expect(sent.message).not.toHaveProperty('notification');
    expect(sent.message['android']).not.toHaveProperty('notification');
    expect((calls[1]?.init.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer oauth-1',
    );
  });

  it('maps FCM errors: dead tokens, outages and bad requests', async () => {
    const error = (status: number, code: string, errorCode?: string) => ({
      status,
      body: {
        error: {
          status: code,
          details: errorCode ? [{ '@type': 'x', errorCode }] : [],
        },
      },
    });
    const { impl } = fakeFetch([
      { status: 200, body: { access_token: 'oauth-1', expires_in: 3600 } },
      error(404, 'NOT_FOUND', 'UNREGISTERED'),
      error(503, 'UNAVAILABLE'),
      error(429, 'RESOURCE_EXHAUSTED', 'QUOTA_EXCEEDED'),
      error(403, 'PERMISSION_DENIED', 'SENDER_ID_MISMATCH'),
    ]);
    const fcm = new FcmPushProvider(account, silentLogger, impl, () => 1_800_000_000_000);
    expect(await fcm.send(message)).toEqual({
      ok: false,
      error: 'UNREGISTERED',
      invalidToken: true,
      retryable: false,
    });
    expect(await fcm.send(message)).toMatchObject({ error: 'UNAVAILABLE', retryable: true });
    expect(await fcm.send(message)).toMatchObject({ error: 'QUOTA_EXCEEDED', retryable: true });
    expect(await fcm.send(message)).toMatchObject({
      error: 'SENDER_ID_MISMATCH',
      invalidToken: false,
      retryable: false,
    });
  });

  it('keeps a phone’s token when the message was at fault, not the token', async () => {
    const invalid = (field: string) => ({
      status: 400,
      body: {
        error: {
          status: 'INVALID_ARGUMENT',
          details: [
            { '@type': 'x', errorCode: 'INVALID_ARGUMENT' },
            { '@type': 'y', fieldViolations: [{ field }] },
          ],
        },
      },
    });
    const { impl } = fakeFetch([
      { status: 200, body: { access_token: 'oauth-1', expires_in: 3600 } },
      invalid('message'),
      invalid('message.token'),
    ]);
    const fcm = new FcmPushProvider(account, silentLogger, impl, () => 1_800_000_000_000);
    expect(await fcm.send(message)).toMatchObject({ ok: false, invalidToken: false });
    expect(await fcm.send(message)).toMatchObject({ ok: false, invalidToken: true });
  });

  it('cuts a long announcement to fit FCM’s 4 KB, in any script', async () => {
    const { impl, calls } = fakeFetch([
      { status: 200, body: { access_token: 'oauth-1', expires_in: 3600 } },
      { status: 200, body: { name: 'm/1' } },
      { status: 200, body: { name: 'm/2' } },
    ]);
    const fcm = new FcmPushProvider(account, silentLogger, impl, () => 1_800_000_000_000);
    await fcm.send({ ...message, title: 'ক'.repeat(120), body: 'ক'.repeat(1000) });
    expect(Buffer.byteLength(calls[1]?.init.body as string)).toBeLessThan(4096);

    await fcm.send({ ...message, body: 'word '.repeat(200) });
    const sent = JSON.parse(calls[2]?.init.body as string) as {
      message: { data: { body: string } };
    };
    expect(sent.message.data.body).toMatch(/word…$/);
  });

  it('reports a failed sign-in to Google as retryable', async () => {
    const { impl } = fakeFetch([{ status: 400, body: { error: 'invalid_grant' } }]);
    const fcm = new FcmPushProvider(account, silentLogger, impl);
    expect(await fcm.send(message)).toMatchObject({ error: 'FCM_AUTH_FAILED', retryable: true });
  });

  it('reads the key file as JSON or base64', () => {
    const json = JSON.stringify(account);
    expect(parseServiceAccount(json).project_id).toBe('musa-test');
    expect(parseServiceAccount(Buffer.from(json).toString('base64')).client_email).toBe(
      account.client_email,
    );
    expect(() => parseServiceAccount('{"project_id":"x"}')).toThrow();
  });
});

describe('push environment', () => {
  it('logs in development and skips in production until a key is set', () => {
    expect(loadEnv(baseEnv).PUSH_PROVIDER).toBe('log');
    expect(
      loadEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        DEPLOY_ENV: 'production',
        SMS_PROVIDER: 'none',
      }).PUSH_PROVIDER,
    ).toBe('none');
    const withKey = loadEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      DEPLOY_ENV: 'production',
      FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(account),
    });
    expect(withKey.PUSH_PROVIDER).toBe('fcm');
    expect(createPushProvider(withKey, silentLogger).name).toBe('fcm');
  });

  it('refuses fcm without a key, a broken key, and log in production', () => {
    expect(() => loadEnv({ ...baseEnv, PUSH_PROVIDER: 'fcm' })).toThrow(
      /FCM_SERVICE_ACCOUNT_JSON: is required/,
    );
    expect(() => loadEnv({ ...baseEnv, FCM_SERVICE_ACCOUNT_JSON: 'not json' })).toThrow(
      /FCM_SERVICE_ACCOUNT_JSON: must be a Firebase service-account key/,
    );
    expect(() =>
      loadEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        DEPLOY_ENV: 'production',
        PUSH_PROVIDER: 'log',
      }),
    ).toThrow(/PUSH_PROVIDER: log is for development/);
  });

  it('never echoes the key in a validation error', () => {
    try {
      loadEnv({ ...baseEnv, FCM_SERVICE_ACCOUNT_JSON: 'secret-looking-value' });
      expect.unreachable();
    } catch (err) {
      expect(String(err)).not.toContain('secret-looking-value');
    }
  });
});

describe('notification wording', () => {
  const winter = {
    id: 'm1',
    title: 'Road signs',
    groupName: 'Evenings',
    startsAt: new Date('2026-12-09T18:00:00Z'),
    endsAt: new Date('2026-12-09T19:30:00Z'),
  };
  const summer = {
    ...winter,
    startsAt: new Date('2027-06-02T17:00:00Z'), // 18:00 BST
    endsAt: new Date('2027-06-02T18:00:00Z'),
  };

  it('gives London clock times in GMT and BST', () => {
    expect(content.meetingScheduled(winter).body).toBe(
      'Wed 9 Dec, 18:00–19:30 (UK time) · Evenings',
    );
    expect(content.meetingScheduled(summer).body).toBe(
      'Wed 2 Jun, 18:00–19:00 (UK time) · Evenings',
    );
  });

  it('says today and tomorrow by the London date, not the UTC one', () => {
    // 23:30 UTC on 30 June is 00:30 BST on 1 July.
    const now = new Date('2027-06-30T23:30:00Z');
    expect(ukRelativeDay(new Date('2027-07-01T17:00:00Z'), now)).toBe('Today');
    expect(ukRelativeDay(new Date('2027-07-02T17:00:00Z'), now)).toBe('Tomorrow');
    expect(ukRelativeDay(new Date('2027-07-05T17:00:00Z'), now)).toBe('Mon 5 Jul');
    expect(content.meetingReminder(winter, new Date('2026-12-08T18:00:00Z')).body).toBe(
      'Tomorrow at 18:00 (UK time) · Evenings',
    );
  });

  it('gives the app what its class card shows, and every type has a preference category', () => {
    expect(content.meetingStarted(winter).data).toEqual({
      type: 'meeting.started',
      meetingId: 'm1',
      meetingTitle: 'Road signs',
      groupName: 'Evenings',
      startsAt: '2026-12-09T18:00:00.000Z',
      endsAt: '2026-12-09T19:30:00.000Z',
    });
    for (const type of Object.values(NotificationType)) {
      expect(CATEGORY_OF[type]).toBeDefined();
    }
  });
});

describe('reminder planning and settings', () => {
  it('plans only reminders still to come', () => {
    const startsAt = new Date('2026-12-08T18:00:00Z');
    const planned = planReminders(startsAt, [1440, 60, 15], new Date('2026-12-08T17:30:00Z'));
    expect(planned.map((p) => [p.offsetMinutes, p.runAt.toISOString()])).toEqual([
      [15, '2026-12-08T17:45:00.000Z'],
    ]);
  });

  it('sorts reminder offsets largest first and rejects repeats and out-of-range values', () => {
    expect(reminderOffsetsSchema.parse([15, 1440, 60])).toEqual([1440, 60, 15]);
    expect(reminderOffsetsSchema.safeParse([60, 60]).success).toBe(false);
    expect(reminderOffsetsSchema.safeParse([4]).success).toBe(false);
    expect(reminderOffsetsSchema.safeParse([10081]).success).toBe(false);
    expect(reminderOffsetsSchema.parse([])).toEqual([]);
    expect(PLATFORM_SETTING_DEFAULTS.reminderOffsetsMinutes).toEqual([1440, 60]);
  });
});
