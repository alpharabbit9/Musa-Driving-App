import { createHash } from 'node:crypto';
import { AccessToken, TokenVerifier } from 'livekit-server-sdk';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { bearer, buildApi, signIn, type SignedIn, type TestApi } from '../helpers/api.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';

/**
 * plan.md Phase 9: the spike's token endpoint and signed webhook receiver, through the real
 * API and PostgreSQL. Since Phase 11 the receiver is the attendance receiver
 * (tests/integration/attendance.test.ts covers what it does with events).
 */

const LIVEKIT = {
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'test_only_livekit_secret_0123456789ab',
  LIVEKIT_SPIKE_ENABLED: true,
} as const;

let db: Database;
let api: TestApi;
let admin: SignedIn;
let instructor: SignedIn;
let student: SignedIn;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db, { env: LIVEKIT });
  const [a, i, s] = await Promise.all([
    createUser(db, { roles: ['ADMIN'], name: 'Alex Morgan' }),
    createUser(db, { roles: ['INSTRUCTOR'], name: 'Priya Shah' }),
    createUser(db, { roles: ['STUDENT'], name: 'Sam Patel' }),
  ]);
  admin = await signIn(api, a.phoneE164);
  instructor = await signIn(api, i.phoneE164);
  student = await signIn(api, s.phoneE164);
});

const tokenFor = (who: SignedIn, body: object = {}) =>
  request(api.app)
    .post('/api/v1/dev/livekit/token')
    .set(...bearer(who.accessToken))
    .send(body);

async function signedWebhook(body: object, secret: string = LIVEKIT.LIVEKIT_API_SECRET) {
  const raw = JSON.stringify(body);
  const jwt = new AccessToken(LIVEKIT.LIVEKIT_API_KEY, secret);
  jwt.sha256 = createHash('sha256').update(raw).digest('base64');
  return { raw, authorization: await jwt.toJwt() };
}

const post = (raw: string, authorization?: string) => {
  const req = request(api.app)
    .post('/api/v1/webhooks/livekit')
    .set('content-type', 'application/webhook+json');
  if (authorization) req.set('authorization', authorization);
  return req.send(raw);
};

const event = (id: string, overrides: object = {}) => ({
  event: 'participant_joined',
  id,
  createdAt: Math.floor(api.clock.now().getTime() / 1000),
  room: { name: 'musa-spike', sid: 'RM_1' },
  participant: { identity: 'user:abc', sid: 'PA_1' },
  ...overrides,
});

describe('POST /dev/livekit/token', () => {
  it('needs a signed-in user', async () => {
    const res = await request(api.app).post('/api/v1/dev/livekit/token').send({});
    expect(res.status).toBe(401);
  });

  it('gives a student a student token for the fixed room, with the identity from the account', async () => {
    const res = await tokenFor(student);
    expect(res.status).toBe(200);
    const data = res.body.data as Record<string, string>;
    expect(data.role).toBe('student');
    expect(data.room).toBe('musa-spike');
    expect(data.identity).toBe(`user:${student.userId}`);
    expect(data.url).toBe('ws://localhost:7880');
    const claims = await new TokenVerifier(
      LIVEKIT.LIVEKIT_API_KEY,
      LIVEKIT.LIVEKIT_API_SECRET,
    ).verify(data.token ?? '');
    expect(claims.video?.canPublishSources).toEqual(['camera', 'microphone']);
  });

  it('gives instructors and admins host tokens with screen share', async () => {
    for (const who of [instructor, admin]) {
      const res = await tokenFor(who);
      expect(res.body.data.role).toBe('host');
      const claims = await new TokenVerifier(
        LIVEKIT.LIVEKIT_API_KEY,
        LIVEKIT.LIVEKIT_API_SECRET,
      ).verify(res.body.data.token as string);
      expect(claims.video?.canPublishSources).toContain('screen_share');
    }
  });

  it('ignores a host flag, room name or identity sent by the client', async () => {
    const res = await tokenFor(student, {
      role: 'host',
      isHost: true,
      room: 'someone-elses-class',
      identity: 'user:admin',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe('student');
    expect(res.body.data.room).toBe('musa-spike');
    expect(res.body.data.identity).toBe(`user:${student.userId}`);
  });
});

describe('GET /dev/livekit/webhooks', () => {
  it('is for admins only', async () => {
    for (const who of [student, instructor]) {
      const res = await request(api.app)
        .get('/api/v1/dev/livekit/webhooks')
        .set(...bearer(who.accessToken));
      expect(res.status).toBe(403);
    }
  });
});

describe('POST /webhooks/livekit', () => {
  it('accepts a signed event and shows it to admins without names or metadata', async () => {
    const { raw, authorization } = await signedWebhook(event('EV_1'));
    const res = await post(raw, authorization);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, duplicate: false });

    const list = await request(api.app)
      .get('/api/v1/dev/livekit/webhooks')
      .set(...bearer(admin.accessToken));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    // The spike room isn't a class, so the receipt is kept but changes no attendance.
    expect(list.body.data[0]).toMatchObject({
      id: 'EV_1',
      event: 'participant_joined',
      status: 'IGNORED',
      reason: 'UNKNOWN_ROOM',
      meetingId: null,
      participant: 'user:abc',
    });
  });

  it('acknowledges a repeated event id without recording it twice', async () => {
    const { raw, authorization } = await signedWebhook(event('EV_2'));
    await post(raw, authorization);
    const again = await post(raw, authorization);
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    const list = await request(api.app)
      .get('/api/v1/dev/livekit/webhooks')
      .set(...bearer(admin.accessToken));
    expect(list.body.data).toHaveLength(1);
  });

  it('rejects a bad signature and records a security event', async () => {
    const { raw, authorization } = await signedWebhook(
      event('EV_3'),
      'an_attacker_does_not_know_the_secret',
    );
    const res = await post(raw, authorization);
    expect(res.status).toBe(401);
    const events = await db.securityEvent.findMany({
      where: { type: 'webhook.signature_invalid' },
    });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0])).not.toContain('attacker');
  });

  it('rejects a request with no signature, and a stale event', async () => {
    const unsigned = await signedWebhook(event('EV_4'));
    expect((await post(unsigned.raw)).status).toBe(401);
    const old = await signedWebhook(
      event('EV_5', { createdAt: Math.floor(api.clock.now().getTime() / 1000) - 3600 }),
    );
    expect((await post(old.raw, old.authorization)).status).toBe(401);
  });

  it('stays on when the spike is off: it is the attendance receiver now', async () => {
    const off = buildApi(db, { env: { ...LIVEKIT, LIVEKIT_SPIKE_ENABLED: false } });
    const unsigned = await request(off.app)
      .post('/api/v1/webhooks/livekit')
      .set('content-type', 'application/webhook+json')
      .send('{}');
    expect(unsigned.status).toBe(401);
    const list = await request(off.app)
      .get('/api/v1/dev/livekit/webhooks')
      .set(...bearer(admin.accessToken));
    expect(list.status).toBe(404);
  });
});
