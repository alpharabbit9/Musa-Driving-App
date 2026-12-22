import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { authenticate, protect, type AuthenticateDeps } from '../../src/middleware/authenticate.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { requestId } from '../../src/middleware/request-id.js';
import { AccessTokenService } from '../../src/shared/auth/access-token.js';
import type { LoadedSession } from '../../src/shared/auth/session-loader.js';
import type { SecurityEventInput } from '../../src/shared/security/security-events.js';
import { SESSION_ID, USER_ID } from '../helpers/auth.js';
import { silentLogger } from '../helpers/test-app.js';

const SECRET = 'unit_test_access_token_secret_0123456789';
const NOW = new Date('2026-12-08T10:00:00Z');

const tokens = new AccessTokenService(SECRET, 900, () => NOW);

function session(overrides: Partial<LoadedSession> = {}): LoadedSession {
  return {
    id: SESSION_ID,
    userId: USER_ID,
    scope: 'FULL',
    client: 'APP',
    expiresAt: new Date('2027-01-07T10:00:00Z'),
    revokedAt: null,
    revocationReason: null,
    user: { status: 'ACTIVE', roles: ['STUDENT'] },
    ...overrides,
  };
}

let stored: LoadedSession | null;
let events: SecurityEventInput[];

function buildApp(guard: 'authenticate' | 'protect' = 'authenticate') {
  const deps: AuthenticateDeps = {
    tokens,
    sessions: { load: (id) => Promise.resolve(stored?.id === id ? stored : null) },
    logger: silentLogger,
    recordSecurityEvent: (event) => {
      events.push(event);
      return Promise.resolve();
    },
    now: () => NOW,
  };
  const app = express();
  app.use(requestId());
  const guards = guard === 'protect' ? protect(deps) : [authenticate(deps)];
  app.get('/me', ...guards, (req, res) => {
    res.json({ auth: req.auth });
  });
  app.use(errorHandler(silentLogger));
  return app;
}

async function bearer(claims = { userId: USER_ID, sessionId: SESSION_ID }) {
  return `Bearer ${(await tokens.sign(claims)).token}`;
}

beforeEach(() => {
  stored = session();
  events = [];
});

describe('authenticate', () => {
  it('loads the session and account into req.auth', async () => {
    const res = await request(buildApp())
      .get('/me')
      .set('authorization', await bearer());
    expect(res.status).toBe(200);
    expect(res.body.auth).toEqual({
      userId: USER_ID,
      sessionId: SESSION_ID,
      sessionScope: 'FULL',
      status: 'ACTIVE',
      roles: ['STUDENT'],
    });
  });

  it('answers 401 UNAUTHENTICATED with WWW-Authenticate when no token is sent', async () => {
    const res = await request(buildApp()).get('/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(res.headers['www-authenticate']).toBe('Bearer');
  });

  it.each([
    ['a non-Bearer scheme', 'Basic dXNlcjpwYXNz'],
    ['a malformed token', 'Bearer not-a-jwt'],
    ['two tokens', 'Bearer a.b.c d.e.f'],
  ])('rejects %s with TOKEN_INVALID', async (_label, header) => {
    const res = await request(buildApp()).get('/me').set('authorization', header);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('rejects a token signed with another key', async () => {
    const forged = await new AccessTokenService('x'.repeat(40), 900, () => NOW).sign({
      userId: USER_ID,
      sessionId: SESSION_ID,
    });
    const res = await request(buildApp()).get('/me').set('authorization', `Bearer ${forged.token}`);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('rejects an expired access token with TOKEN_EXPIRED', async () => {
    const old = await new AccessTokenService(
      SECRET,
      900,
      () => new Date('2026-12-08T09:00:00Z'),
    ).sign({ userId: USER_ID, sessionId: SESSION_ID });
    const res = await request(buildApp()).get('/me').set('authorization', `Bearer ${old.token}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('rejects a revoked session even though the token is still valid (ADR-006)', async () => {
    stored = session({
      revokedAt: new Date('2026-12-08T09:59:00Z'),
      revocationReason: 'ACCOUNT_SUSPENDED',
    });
    const res = await request(buildApp())
      .get('/me')
      .set('authorization', await bearer());
    expect(res.status).toBe(401);
    // The reason lets the app say "your account was suspended" instead of a bare sign-out.
    expect(res.body.error).toMatchObject({
      code: 'SESSION_REVOKED',
      details: { reason: 'ACCOUNT_SUSPENDED' },
    });
  });

  it('treats an unknown session like a revoked one, without a reason', async () => {
    stored = null;
    const res = await request(buildApp())
      .get('/me')
      .set('authorization', await bearer());
    expect(res.body.error).toMatchObject({ code: 'SESSION_REVOKED', details: null });
  });

  it('rejects an expired session with SESSION_EXPIRED', async () => {
    stored = session({ expiresAt: new Date('2026-12-08T09:00:00Z') });
    const res = await request(buildApp())
      .get('/me')
      .set('authorization', await bearer());
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
  });

  it('refuses a token naming another user’s session and records a security event', async () => {
    const attacker = '01936b2e-0000-7000-8000-0000000000ff';
    const res = await request(buildApp())
      .get('/me')
      .set('authorization', await bearer({ userId: attacker, sessionId: SESSION_ID }));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
    expect(events).toEqual([
      expect.objectContaining({
        type: 'session.token_mismatch',
        severity: 'CRITICAL',
        userId: USER_ID,
        metadata: { tokenUserId: attacker },
      }),
    ]);
  });

  it('does not itself block non-active accounts (that is requireActive’s job)', async () => {
    stored = session({
      user: { status: 'PENDING_APPROVAL', roles: ['STUDENT'] },
      scope: 'STATUS_ONLY',
    });
    const res = await request(buildApp())
      .get('/me')
      .set('authorization', await bearer());
    expect(res.status).toBe(200);
  });
});

describe('protect', () => {
  it('adds the ACTIVE-account check', async () => {
    stored = session({ user: { status: 'SUSPENDED', roles: ['STUDENT'] } });
    const res = await request(buildApp('protect'))
      .get('/me')
      .set('authorization', await bearer());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });
});

describe('AccessTokenService', () => {
  it('signs only the user and session ids, with a 15-minute default lifetime', async () => {
    const { token, expiresAt } = await tokens.sign({ userId: USER_ID, sessionId: SESSION_ID });
    expect(expiresAt.toISOString()).toBe('2026-12-08T10:15:00.000Z');
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString());
    expect(Object.keys(payload).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'sid', 'sub']);
  });

  it('rejects an unsigned (alg: none) token', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        sub: USER_ID,
        sid: SESSION_ID,
        iss: 'musa-api',
        aud: 'musa-app',
        iat: 1,
        exp: 9e9,
      }),
    ).toString('base64url');
    await expect(tokens.verify(`${header}.${body}.`)).rejects.toMatchObject({
      code: 'TOKEN_INVALID',
    });
  });

  it('rejects a short secret at construction', () => {
    expect(() => new AccessTokenService('short', 900)).toThrow(/32 characters/);
  });
});
