import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../src/shared/auth/auth-context.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { requestId } from '../../src/middleware/request-id.js';
import {
  assertAllowed,
  hasRole,
  requireActive,
  requireRole,
} from '../../src/middleware/authorize.js';
import { authContext } from '../helpers/auth.js';
import { silentLogger } from '../helpers/test-app.js';

/** A tiny app: fake auth context -> guards under test -> 200. */
function appWith(auth: AuthContext | undefined, ...guards: RequestHandler[]) {
  const app = express();
  app.use(requestId());
  app.use((req, _res, next) => {
    req.auth = auth;
    next();
  });
  app.get('/protected', ...guards, (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler(silentLogger));
  return app;
}

describe('requireActive', () => {
  it('lets an ACTIVE account with a full session through', async () => {
    const res = await request(appWith(authContext(), requireActive())).get('/protected');
    expect(res.status).toBe(200);
  });

  it.each([
    ['PENDING_APPROVAL', 'ACCOUNT_PENDING_APPROVAL'],
    ['REJECTED', 'ACCOUNT_REJECTED'],
    ['SUSPENDED', 'ACCOUNT_SUSPENDED'],
    ['DEACTIVATED', 'ACCOUNT_DEACTIVATED'],
  ] as const)('blocks a %s account with 403 %s', async (status, code) => {
    const res = await request(appWith(authContext({ status }), requireActive())).get('/protected');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(code);
    expect(res.body.error.requestId).toMatch(/^req_/);
  });

  it('sends a leftover status-only session back to sign-in', async () => {
    const res = await request(
      appWith(authContext({ sessionScope: 'STATUS_ONLY' }), requireActive()),
    ).get('/protected');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_REVOKED');
  });

  it('answers 401 when authenticate never ran (deny by default)', async () => {
    const res = await request(appWith(undefined, requireActive())).get('/protected');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('requireRole', () => {
  it('allows a matching role and forbids others', async () => {
    const instructorOnly = requireRole('INSTRUCTOR');
    expect(
      (
        await request(appWith(authContext({ roles: ['INSTRUCTOR'] }), instructorOnly)).get(
          '/protected',
        )
      ).status,
    ).toBe(200);
    const res = await request(appWith(authContext({ roles: ['STUDENT'] }), instructorOnly)).get(
      '/protected',
    );
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('lets ADMIN through instructor routes (D5) but not student-only routes', async () => {
    const admin = authContext({ roles: ['ADMIN'] });
    expect(
      (await request(appWith(admin, requireRole('INSTRUCTOR'))).get('/protected')).status,
    ).toBe(200);
    expect((await request(appWith(admin, requireRole('STUDENT'))).get('/protected')).status).toBe(
      403,
    );
  });

  it('forbids an account with no roles', async () => {
    const res = await request(
      appWith(authContext({ roles: [] }), requireRole('STUDENT', 'ADMIN')),
    ).get('/protected');
    expect(res.status).toBe(403);
  });

  it('hasRole: STUDENT does not imply anything else', () => {
    const student = authContext({ roles: ['STUDENT'] });
    expect(hasRole(student, 'INSTRUCTOR')).toBe(false);
    expect(hasRole(student, 'ADMIN')).toBe(false);
  });
});

describe('assertAllowed', () => {
  it('conceals records outside scope as 404, forbids visible ones with 403', () => {
    expect(() => {
      assertAllowed(false, { conceal: true });
    }).toThrow(expect.objectContaining({ status: 404, code: 'NOT_FOUND' }));
    expect(() => {
      assertAllowed(false);
    }).toThrow(expect.objectContaining({ status: 403, code: 'FORBIDDEN' }));
    expect(() => {
      assertAllowed(true);
    }).not.toThrow();
  });
});
