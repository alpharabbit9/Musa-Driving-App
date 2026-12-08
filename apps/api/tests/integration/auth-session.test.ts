import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { withTransaction } from '../../src/infrastructure/database/transaction.js';
import { setAccountStatus } from '../../src/modules/users/account-status.js';
import { bearer, buildApi, signIn, verifyFor, ANDROID, type TestApi } from '../helpers/api.js';
import {
  connectTestDb,
  createSession,
  createUser,
  nextPhone,
  resetDatabase,
} from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';

let db: Database;
let api: TestApi;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db);
});

const get = (path: string, token: string) =>
  request(api.app)
    .get(`/api/v1${path}`)
    .set(...bearer(token));

const refresh = (refreshToken: string) =>
  request(api.app).post('/api/v1/auth/session/refresh').send({ refreshToken });

describe('registration (new number)', () => {
  it('creates a pending student with a status-only session, audit row and outbox event', async () => {
    const phone = nextPhone();
    const res = await verifyFor(api, phone);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      newAccount: true,
      tokens: { tokenType: 'Bearer' },
      me: {
        user: { phoneE164: phone, status: 'PENDING_APPROVAL', roles: ['STUDENT'], name: null },
        session: { scope: 'STATUS_ONLY' },
      },
    });

    const user = await db.user.findUniqueOrThrow({ where: { phoneE164: phone } });
    expect(user.phoneVerifiedAt).not.toBeNull();
    const audit = await db.auditLog.findMany({ where: { targetId: user.id } });
    expect(audit.map((row) => row.action)).toEqual(['account.registered']);
    const events = await db.outboxEvent.findMany({ where: { aggregateId: user.id } });
    expect(events.map((row) => row.type)).toEqual(['registration.submitted']);
    expect(api.published).toEqual([events[0]?.id]);

    const device = await db.device.findFirstOrThrow({ where: { userId: user.id } });
    expect(device).toMatchObject({ platform: 'ANDROID', model: 'Pixel 8', appVersion: '0.1.0+1' });
  });

  it('lets a pending applicant read their status and give their name, nothing else', async () => {
    const pending = await signIn(api, nextPhone());

    expect((await get('/auth/me', pending.accessToken)).status).toBe(200);

    const named = await request(api.app)
      .patch('/api/v1/auth/registration')
      .set(...bearer(pending.accessToken))
      .send({ name: '  Amelia   Clarke ' });
    expect(named.status).toBe(200);
    expect(named.body.data).toMatchObject({ status: 'PENDING_APPROVAL', name: 'Amelia Clarke' });

    const status = await get('/auth/registration-status', pending.accessToken);
    expect(status.body.data).toMatchObject({ status: 'PENDING_APPROVAL', name: 'Amelia Clarke' });

    // Protected platform routes are closed to a pending account.
    const profile = await get('/users/me', pending.accessToken);
    expect(profile.status).toBe(403);
    expect(profile.body.error.code).toBe('ACCOUNT_PENDING_APPROVAL');
  });

  it('rejects names that are not names', async () => {
    const pending = await signIn(api, nextPhone());
    for (const name of ['A', '<script>', '12345', 'x'.repeat(101)]) {
      const res = await request(api.app)
        .patch('/api/v1/auth/registration')
        .set(...bearer(pending.accessToken))
        .send({ name });
      expect(res.status).toBe(400);
    }
  });

  it('replaces (not blocks) a pending applicant’s earlier status-only session', async () => {
    const phone = nextPhone();
    const first = await signIn(api, phone);
    const second = await signIn(api, phone);
    expect(second.sessionId).not.toBe(first.sessionId);

    const old = await get('/auth/me', first.accessToken);
    expect(old.status).toBe(401);
    expect(old.body.error).toMatchObject({
      code: 'SESSION_REVOKED',
      details: { reason: 'SUPERSEDED' },
    });
  });

  it('gives an approved applicant a full session when they sign in again', async () => {
    const phone = nextPhone();
    const pending = await signIn(api, phone);
    await withTransaction({ db, logger: silentLogger }, (tx) =>
      setAccountStatus(tx, {
        userId: pending.userId,
        status: 'ACTIVE',
        actor: { system: 'test' },
        now: new Date(),
      }),
    );
    // The waiting screen learns the outcome with its status-only session...
    const status = await get('/auth/registration-status', pending.accessToken);
    expect(status.body.data.status).toBe('ACTIVE');
    // ...which still cannot reach platform routes.
    expect((await get('/users/me', pending.accessToken)).body.error.code).toBe('SESSION_REVOKED');

    const full = await signIn(api, phone);
    expect(full.body).toMatchObject({ newAccount: false, me: { session: { scope: 'FULL' } } });
    expect((await get('/users/me', full.accessToken)).status).toBe(200);
    const old = await db.session.findUniqueOrThrow({ where: { id: pending.sessionId } });
    expect(old.revocationReason).toBe('ACCOUNT_STATUS_CHANGED');
  });
});

describe('sign-in (existing accounts)', () => {
  it('signs a seeded-style admin in with a full session and admin role', async () => {
    const admin = await createUser(db, { roles: ['ADMIN'], name: 'Alex Morgan' });
    const signedIn = await signIn(api, admin.phoneE164);
    expect(signedIn.body).toMatchObject({
      newAccount: false,
      me: { user: { roles: ['ADMIN'], status: 'ACTIVE' }, session: { scope: 'FULL' } },
    });
    const profile = await get('/users/me', signedIn.accessToken);
    expect(profile.body.data).toMatchObject({ name: 'Alex Morgan', roles: ['ADMIN'] });
    const user = await db.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(user.lastSignedInAt).not.toBeNull();
  });

  it('blocks a second device while the first session is active (no silent replacement)', async () => {
    const student = await createUser(db);
    const first = await signIn(api, student.phoneE164);

    api.clock.advance(61_000);
    const second = await verifyFor(api, student.phoneE164, { ...ANDROID, model: 'Galaxy S24' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('ACTIVE_SESSION_EXISTS');
    expect(second.body.error.message).toMatch(/Contact the school/);

    // The first device is untouched.
    expect((await get('/users/me', first.accessToken)).status).toBe(200);
    expect(await db.session.count({ where: { userId: student.id, revokedAt: null } })).toBe(1);
  });

  it('lets only one of two concurrent sign-ins win', async () => {
    const student = await createUser(db);
    const attempts = await Promise.allSettled([
      api.services.sessions.signIn({ phoneE164: student.phoneE164, device: ANDROID }),
      api.services.sessions.signIn({ phoneE164: student.phoneE164, device: ANDROID }),
      api.services.sessions.signIn({ phoneE164: student.phoneE164, device: ANDROID }),
    ]);
    const won = attempts.filter((result) => result.status === 'fulfilled');
    const lost = attempts.filter((result) => result.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(2);
    for (const result of lost) {
      expect((result.reason as { code: string }).code).toBe('ACTIVE_SESSION_EXISTS');
    }
    expect(await db.session.count({ where: { userId: student.id, revokedAt: null } })).toBe(1);
  });

  it('does not let an expired session block signing in', async () => {
    const student = await createUser(db);
    const stale = await createSession(db, student.id, {
      createdAt: new Date('2026-10-01T10:00:00Z'),
      expiresAt: new Date('2026-10-31T10:00:00Z'),
    });
    const signedIn = await signIn(api, student.phoneE164);
    expect(signedIn.sessionId).not.toBe(stale.id);
    const old = await db.session.findUniqueOrThrow({ where: { id: stale.id } });
    expect(old.revocationReason).toBe('EXPIRED');
  });

  it.each([
    ['REJECTED', 'ACCOUNT_REJECTED'],
    ['SUSPENDED', 'ACCOUNT_SUSPENDED'],
    ['DEACTIVATED', 'ACCOUNT_DEACTIVATED'],
  ] as const)('refuses a %s account with %s and no session', async (status, code) => {
    const user = await createUser(db, { status });
    await db.user.update({
      where: { id: user.id },
      data: { statusReason: 'Missed three classes' },
    });
    api.clock.advance(61_000);
    const res = await verifyFor(api, user.phoneE164);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code, details: { reason: 'Missed three classes' } });
    expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe('suspension and deactivation', () => {
  it('end the active session immediately', async () => {
    const student = await createUser(db);
    const signedIn = await signIn(api, student.phoneE164);

    await withTransaction({ db, logger: silentLogger }, (tx) =>
      setAccountStatus(tx, {
        userId: student.id,
        status: 'SUSPENDED',
        reason: 'Please contact the office',
        actor: { system: 'test' },
        now: new Date(),
      }),
    );

    const res = await get('/users/me', signedIn.accessToken);
    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({
      code: 'SESSION_REVOKED',
      details: { reason: 'ACCOUNT_SUSPENDED' },
    });
    expect((await refresh(signedIn.refreshToken)).status).toBe(401);
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'account.suspended' } });
    expect(audit.metadata).toMatchObject({ sessionsRevoked: 1 });
  });
});

describe('POST /auth/session/refresh', () => {
  it('rotates the refresh token and keeps the session', async () => {
    const student = await createUser(db);
    const signedIn = await signIn(api, student.phoneE164);

    const res = await refresh(signedIn.refreshToken);
    expect(res.status).toBe(200);
    const next = res.body.data as { accessToken: string; refreshToken: string };
    expect(next.refreshToken).not.toBe(signedIn.refreshToken);
    expect((await get('/users/me', next.accessToken)).status).toBe(200);

    const session = await db.session.findUniqueOrThrow({ where: { id: signedIn.sessionId } });
    expect(session.rotationCount).toBe(1);
    // Rotation does not extend the 30-day lifetime.
    expect(res.body.data.refreshTokenExpiresAt).toBe(session.expiresAt.toISOString());
  });

  it('detects reuse of an old refresh token, revokes the session and records it', async () => {
    const student = await createUser(db);
    const signedIn = await signIn(api, student.phoneE164);
    const rotated = (await refresh(signedIn.refreshToken)).body.data as { refreshToken: string };

    const replay = await refresh(signedIn.refreshToken);
    expect(replay.status).toBe(401);
    expect(replay.body.error).toMatchObject({
      code: 'SESSION_REVOKED',
      details: { reason: 'REFRESH_TOKEN_REUSE' },
    });

    // Both the attacker's and the victim's copies are now useless.
    expect((await refresh(rotated.refreshToken)).status).toBe(401);
    expect((await get('/users/me', signedIn.accessToken)).status).toBe(401);
    const events = await db.securityEvent.findMany({ where: { type: 'refresh_token.reuse' } });
    expect(events).toHaveLength(1);
    expect(events[0]?.sessionId).toBe(signedIn.sessionId);

    // A revoked session no longer blocks signing in again.
    expect((await signIn(api, student.phoneE164)).sessionId).not.toBe(signedIn.sessionId);
  });

  it('refuses unknown tokens and expired sessions', async () => {
    const unknown = await refresh('not-a-real-token');
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('SESSION_REVOKED');

    const student = await createUser(db);
    const signedIn = await signIn(api, student.phoneE164);
    api.clock.advance(31 * 24 * 3600 * 1000);
    const expired = await refresh(signedIn.refreshToken);
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe('SESSION_EXPIRED');
  });

  it('rate-limits refreshes per session', async () => {
    const student = await createUser(db);
    let { refreshToken } = await signIn(api, student.phoneE164);
    let last = 200;
    for (let i = 0; i < 31 && last === 200; i++) {
      const res = await refresh(refreshToken);
      last = res.status;
      if (res.status === 200)
        refreshToken = (res.body.data as { refreshToken: string }).refreshToken;
    }
    expect(last).toBe(429);
  });
});

describe('access tokens', () => {
  it('expire after 15 minutes with TOKEN_EXPIRED, and refresh brings access back', async () => {
    const student = await createUser(db);
    const signedIn = await signIn(api, student.phoneE164);
    api.clock.advance(16 * 60 * 1000);
    const res = await get('/users/me', signedIn.accessToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');

    const renewed = (await refresh(signedIn.refreshToken)).body.data as { accessToken: string };
    expect((await get('/users/me', renewed.accessToken)).status).toBe(200);
  });
});

describe('POST /auth/logout', () => {
  it('revokes the session so neither token works, and frees the account to sign in', async () => {
    const student = await createUser(db);
    const signedIn = await signIn(api, student.phoneE164);

    const out = await request(api.app)
      .post('/api/v1/auth/logout')
      .set(...bearer(signedIn.accessToken));
    expect(out.status).toBe(204);

    const after = await get('/users/me', signedIn.accessToken);
    expect(after.body.error).toMatchObject({
      code: 'SESSION_REVOKED',
      details: { reason: 'LOGOUT' },
    });
    expect((await refresh(signedIn.refreshToken)).status).toBe(401);

    expect((await signIn(api, student.phoneE164)).sessionId).not.toBe(signedIn.sessionId);
  });
});

describe('/users/me', () => {
  it('updates the name only, and refuses other fields', async () => {
    const student = await createUser(db, { name: 'Oliver Bennett' });
    const signedIn = await signIn(api, student.phoneE164);

    const ok = await request(api.app)
      .patch('/api/v1/users/me')
      .set(...bearer(signedIn.accessToken))
      .send({ name: 'Ollie Bennett' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.name).toBe('Ollie Bennett');
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'user.updated' } });
    expect(audit).toMatchObject({
      before: { name: 'Oliver Bennett' },
      after: { name: 'Ollie Bennett' },
    });

    const sneaky = await request(api.app)
      .patch('/api/v1/users/me')
      .set(...bearer(signedIn.accessToken))
      .send({ name: 'Ollie', status: 'ACTIVE', phoneE164: '+447700900999' });
    expect(sneaky.status).toBe(400);
    expect(sneaky.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('stores the curly apostrophe phone keyboards type as a plain one', async () => {
    const student = await createUser(db, { name: 'Siobhan Brien' });
    const signedIn = await signIn(api, student.phoneE164);

    const res = await request(api.app)
      .patch('/api/v1/users/me')
      .set(...bearer(signedIn.accessToken))
      .send({ name: 'Siobhan O’Brien' });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe("Siobhan O'Brien");
  });
});
