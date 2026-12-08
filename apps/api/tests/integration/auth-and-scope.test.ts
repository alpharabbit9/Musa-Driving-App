import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { protect, type AuthenticateDeps } from '../../src/middleware/authenticate.js';
import { assertAllowed, requireAuth, requireRole } from '../../src/middleware/authorize.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { requestId } from '../../src/middleware/request-id.js';
import {
  canTeachGroup,
  canViewGroup,
  visibleCoursesWhere,
  visibleGroupsWhere,
} from '../../src/modules/groups/groups.policy.js';
import { AccessTokenService } from '../../src/shared/auth/access-token.js';
import type { AuthContext } from '../../src/shared/auth/auth-context.js';
import { PrismaScopeLookup } from '../../src/shared/auth/scope-lookup.js';
import { PrismaSessionLoader } from '../../src/shared/auth/session-loader.js';
import { findPage } from '../../src/shared/http/pagination.js';
import { IdentifierHasher } from '../../src/shared/security/identifier-hash.js';
import { SecurityEventWriter } from '../../src/shared/security/security-events.js';
import { seedDevData, seedIds } from '../../prisma/seed/dev-data.js';
import { connectTestDb, createSession, resetDatabase } from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';

let db: Database;
let app: express.Express;
const tokens = new AccessTokenService('test_only_access_token_secret_not_for_real_use', 900);

/** Builds a realistic protected router: protect() + role + resource policy, on real data. */
function buildApp(): express.Express {
  const hasher = new IdentifierHasher('test_only_identifier_hash_secret_not_for_real_use');
  const securityEvents = new SecurityEventWriter(hasher, silentLogger);
  const deps: AuthenticateDeps = {
    tokens,
    sessions: new PrismaSessionLoader(db),
    logger: silentLogger,
    recordSecurityEvent: (event) => securityEvents.record(db, event),
  };
  const scope = new PrismaScopeLookup(db);
  const router = express.Router();
  router.use(protect(deps));
  router.get('/groups', async (req, res) => {
    const auth = requireAuth(req);
    const page = await findPage({ page: 1, pageSize: 50 }, visibleGroupsWhere(auth), {
      count: (where) => db.group.count({ where }),
      find: (where, skip, take) =>
        db.group.findMany({ where, skip, take, orderBy: { name: 'asc' }, select: { name: true } }),
    });
    res.json({ names: page.items.map((group) => group.name), total: page.meta.total });
  });
  router.get('/groups/:groupId', async (req, res) => {
    const groupId = req.params['groupId'];
    assertAllowed(await canViewGroup(requireAuth(req), groupId, scope), { conceal: true });
    res.json({ ok: true });
  });
  router.get('/groups/:groupId/students', requireRole('INSTRUCTOR'), async (req, res) => {
    const groupId = String(req.params['groupId']);
    assertAllowed(await canTeachGroup(requireAuth(req), groupId, scope));
    res.json({ ok: true });
  });

  const application = express();
  application.use(requestId());
  application.use('/api/v1', router);
  application.use(errorHandler(silentLogger));
  return application;
}

async function signIn(userKey: string): Promise<{ authorization: string; sessionId: string }> {
  const userId = seedIds.user(userKey);
  const session = await createSession(db, userId);
  const { token } = await tokens.sign({ userId, sessionId: session.id });
  return { authorization: `Bearer ${token}`, sessionId: session.id };
}

function auth(userKey: string, roles: AuthContext['roles']): AuthContext {
  return {
    userId: seedIds.user(userKey),
    sessionId: '01936b2e-0000-7000-8000-0000000000aa',
    sessionScope: 'FULL',
    status: 'ACTIVE',
    roles,
  };
}

beforeAll(() => {
  db = connectTestDb();
  app = buildApp();
});
afterAll(async () => {
  await db.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(db);
  await seedDevData(db);
});

describe('authenticate + requireActive against PostgreSQL', () => {
  it('lets an active instructor in', async () => {
    const { authorization } = await signIn('instructorDaniel');
    const res = await request(app).get('/api/v1/groups').set('authorization', authorization);
    expect(res.status).toBe(200);
  });

  it('blocks a revoked session on the very next request (lost-phone revocation, D4)', async () => {
    const { authorization, sessionId } = await signIn('studentOliver');
    expect(
      (await request(app).get('/api/v1/groups').set('authorization', authorization)).status,
    ).toBe(200);

    await db.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date(), revocationReason: 'ADMIN_REVOKED' },
    });

    const res = await request(app).get('/api/v1/groups').set('authorization', authorization);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_REVOKED');
  });

  it.each([
    ['pendingJack', 'ACCOUNT_PENDING_APPROVAL'],
    ['suspendedLiam', 'ACCOUNT_SUSPENDED'],
    ['rejectedGrace', 'ACCOUNT_REJECTED'],
  ])('denies %s with %s, even with an enrollment', async (userKey, code) => {
    const { authorization } = await signIn(userKey);
    const res = await request(app).get('/api/v1/groups').set('authorization', authorization);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(code);
  });

  it('records a security event for a token naming another user’s session', async () => {
    const { sessionId } = await signIn('studentOliver');
    const { token } = await tokens.sign({ userId: seedIds.user('studentSophie'), sessionId });
    const res = await request(app).get('/api/v1/groups').set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    const events = await db.securityEvent.findMany();
    expect(events).toEqual([
      expect.objectContaining({
        type: 'session.token_mismatch',
        severity: 'CRITICAL',
        userId: seedIds.user('studentOliver'),
        sessionId,
      }),
    ]);
    expect(events[0]?.ipHash).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('resource scope against the seeded school', () => {
  it('lists only the groups each caller may see, and counts only those', async () => {
    const cases: [string, string[]][] = [
      ['admin', ['Saturday Mornings – Group B', 'Sunday Group', 'Weekday Evenings – Group A']],
      ['instructorDaniel', ['Saturday Mornings – Group B', 'Weekday Evenings – Group A']],
      // Priya's Saturday assignment was removed: it no longer counts.
      ['instructorPriya', ['Sunday Group']],
      // Oliver is enrolled in two groups (plan.md A3).
      ['studentOliver', ['Saturday Mornings – Group B', 'Weekday Evenings – Group A']],
      // Harry's weekday enrollment was removed.
      ['studentHarry', ['Saturday Mornings – Group B']],
    ];
    for (const [userKey, expected] of cases) {
      const { authorization } = await signIn(userKey);
      const res = await request(app).get('/api/v1/groups').set('authorization', authorization);
      expect({ userKey, ...res.body }).toEqual({
        userKey,
        names: expected,
        total: expected.length,
      });
    }
  });

  it('conceals groups outside a student’s scope as 404', async () => {
    const { authorization } = await signIn('studentAisha');
    const own = await request(app)
      .get(`/api/v1/groups/${seedIds.group('motorcycleSunday')}`)
      .set('authorization', authorization);
    const other = await request(app)
      .get(`/api/v1/groups/${seedIds.group('carWeekday')}`)
      .set('authorization', authorization);
    expect(own.status).toBe(200);
    expect(other.status).toBe(404);
  });

  it('keeps instructors to their assigned groups; admins reach every group (D5)', async () => {
    const priya = await signIn('instructorPriya');
    const forbidden = await request(app)
      .get(`/api/v1/groups/${seedIds.group('carWeekday')}/students`)
      .set('authorization', priya.authorization);
    expect(forbidden.status).toBe(403);

    const admin = await signIn('admin');
    const allowed = await request(app)
      .get(`/api/v1/groups/${seedIds.group('carWeekday')}/students`)
      .set('authorization', admin.authorization);
    expect(allowed.status).toBe(200);

    const student = await signIn('studentOliver');
    const studentRes = await request(app)
      .get(`/api/v1/groups/${seedIds.group('carWeekday')}/students`)
      .set('authorization', student.authorization);
    expect(studentRes.status).toBe(403);
  });

  it('shows courses only through visible groups (archived course has none)', async () => {
    const names = async (who: AuthContext) =>
      (await db.course.findMany({ where: visibleCoursesWhere(who), orderBy: { name: 'asc' } })).map(
        (course) => course.name,
      );
    expect(await names(auth('studentAisha', ['STUDENT']))).toEqual(['Motorcycle Theory Test']);
    expect(await names(auth('instructorDaniel', ['INSTRUCTOR']))).toEqual([
      'Car Theory Test Preparation',
    ]);
    expect(await names(auth('admin', ['ADMIN']))).toHaveLength(3);
  });

  it('PrismaScopeLookup ignores removed enrollments and assignments', async () => {
    const scope = new PrismaScopeLookup(db);
    expect(
      await scope.hasActiveEnrollment(seedIds.user('studentHarry'), seedIds.group('carWeekday')),
    ).toBe(false);
    expect(
      await scope.hasActiveEnrollment(seedIds.user('studentHarry'), seedIds.group('carSaturday')),
    ).toBe(true);
    expect(
      await scope.hasActiveAssignment(
        seedIds.user('instructorPriya'),
        seedIds.group('carSaturday'),
      ),
    ).toBe(false);
  });
});

describe('dev seed', () => {
  it('is safe to run again: same rows, no duplicates', async () => {
    const before = await Promise.all([db.user.count(), db.enrollment.count(), db.userRole.count()]);
    await seedDevData(db);
    const after = await Promise.all([db.user.count(), db.enrollment.count(), db.userRole.count()]);
    expect(after).toEqual(before);
    expect(before[0]).toBe(13);
  });
});
