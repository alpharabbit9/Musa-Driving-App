import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import {
  bearer,
  buildApi,
  signIn,
  verifyFor,
  type SignedIn,
  type TestApi,
} from '../helpers/api.js';
import { connectTestDb, createUser, nextPhone, resetDatabase } from '../helpers/db.js';

/**
 * plan.md Phase 4: admin accounts, sessions and audit, through the real API and PostgreSQL.
 */

let db: Database;
let api: TestApi;
let admin: SignedIn;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db);
  const adminUser = await createUser(db, { roles: ['ADMIN'], name: 'Alex Morgan' });
  admin = await signIn(api, adminUser.phoneE164);
});

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

function call(who: SignedIn | null, method: Method, path: string, body?: object) {
  let req = request(api.app)[method](`/api/v1/admin${path}`);
  if (who) req = req.set(...bearer(who.accessToken));
  return body ? req.send(body) : req;
}

const as = (who: SignedIn) => ({
  get: (path: string) => call(who, 'get', path),
  post: (path: string, body?: object) => call(who, 'post', path, body),
  patch: (path: string, body: object) => call(who, 'patch', path, body),
  put: (path: string) => call(who, 'put', path),
  delete: (path: string) => call(who, 'delete', path),
});

const asAdmin = () => as(admin);

const getMe = (who: SignedIn) =>
  request(api.app)
    .get('/api/v1/users/me')
    .set(...bearer(who.accessToken));

/** One field of every item in a list response. */
function pluck(res: { body: unknown }, key: string): unknown[] {
  return (res.body as { data: Record<string, unknown>[] }).data.map((item) => item[key]);
}

async function actionsFor(targetId: string): Promise<string[]> {
  const rows = await db.auditLog.findMany({ where: { targetId }, select: { action: true } });
  return rows.map((row) => row.action).sort();
}

async function eventsFor(userId: string): Promise<string[]> {
  const rows = await db.outboxEvent.findMany({ where: { aggregateId: userId } });
  return rows.map((row) => row.type).sort();
}

// ---------------------------------------------------------------------------------------------

describe('access control', () => {
  const ID = '00000000-0000-7000-8000-000000000000';
  const routes: [Method, string][] = [
    ['get', '/dashboard'],
    ['get', '/registrations'],
    ['post', `/registrations/${ID}/approve`],
    ['post', `/registrations/${ID}/reject`],
    ['get', '/users'],
    ['post', '/users'],
    ['get', `/users/${ID}`],
    ['patch', `/users/${ID}`],
    ['post', `/users/${ID}/suspend`],
    ['post', `/users/${ID}/reactivate`],
    ['post', `/users/${ID}/deactivate`],
    ['put', `/users/${ID}/roles/ADMIN`],
    ['delete', `/users/${ID}/roles/STUDENT`],
    ['get', `/users/${ID}/sessions`],
    ['get', '/sessions'],
    ['post', `/sessions/${ID}/revoke`],
    ['get', '/audit-logs'],
  ];

  it('refuses students and instructors on every admin route, and changes nothing', async () => {
    const target = await createUser(db, { status: 'PENDING_APPROVAL' });
    const body = {
      reason: 'Not allowed',
      name: 'Someone Else',
      phone: nextPhone(),
      roles: ['ADMIN'],
    };

    for (const role of ['STUDENT', 'INSTRUCTOR'] as const) {
      const user = await createUser(db, { roles: [role] });
      const who = await signIn(api, user.phoneE164);
      for (const [method, template] of routes) {
        const res = await call(who, method, template.replace(ID, target.id), body);
        expect(res.status, `${role} ${method.toUpperCase()} ${template}`).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    }

    const after = await db.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(after.status).toBe('PENDING_APPROVAL');
    expect(await db.auditLog.count({ where: { targetId: target.id } })).toBe(0);
    expect(await db.user.count({ where: { name: 'Someone Else' } })).toBe(0);
  });

  it('needs a token on every admin route', async () => {
    for (const [method, path] of routes) {
      const res = await call(null, method, path);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(401);
    }
  });

  it('applies a removed admin role on the very next request', async () => {
    const second = await createUser(db, { roles: ['ADMIN', 'INSTRUCTOR'] });
    const secondAdmin = await signIn(api, second.phoneE164);
    expect((await as(secondAdmin).get('/dashboard')).status).toBe(200);

    const removed = await asAdmin().delete(`/users/${second.id}/roles/ADMIN`);
    expect(removed.status).toBe(200);
    expect(removed.body.data.user.roles).toEqual(['INSTRUCTOR']);

    const res = await as(secondAdmin).get('/dashboard');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

// ---------------------------------------------------------------------------------------------

describe('registrations', () => {
  it('runs the onboarding loop: register, admin approves, student signs in', async () => {
    const phone = nextPhone();
    const registered = await verifyFor(api, phone);
    expect(registered.status).toBe(200);
    const waiting = registered.body.data as {
      tokens: { accessToken: string };
      me: { user: { id: string } };
    };
    const userId = waiting.me.user.id;
    await request(api.app)
      .patch('/api/v1/auth/registration')
      .set(...bearer(waiting.tokens.accessToken))
      .send({ name: 'Amelia Clarke' })
      .expect(200);

    const queue = await asAdmin().get('/registrations');
    expect(queue.status).toBe(200);
    expect(queue.body.data).toEqual([
      expect.objectContaining({ id: userId, name: 'Amelia Clarke', status: 'PENDING_APPROVAL' }),
    ]);
    expect(queue.body.meta).toMatchObject({ page: 1, pageSize: 20, total: 1, totalPages: 1 });

    const approved = await asAdmin().post(`/registrations/${userId}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({
      changed: true,
      user: {
        id: userId,
        status: 'ACTIVE',
        approvedBy: { id: admin.userId, name: 'Alex Morgan' },
        roles: ['STUDENT'],
      },
    });

    // The waiting screen sees the approval, then the student signs in for a full session.
    const status = await request(api.app)
      .get('/api/v1/auth/registration-status')
      .set(...bearer(waiting.tokens.accessToken));
    expect(status.body.data).toMatchObject({ status: 'ACTIVE' });

    const student = await signIn(api, phone);
    expect(student.body).toMatchObject({ me: { session: { scope: 'FULL' } } });
    expect((await getMe(student)).status).toBe(200);

    expect(await actionsFor(userId)).toEqual([
      'account.approved',
      'account.registered',
      'user.updated',
    ]);
    expect(await eventsFor(userId)).toEqual(['account.approved', 'registration.submitted']);
    const approval = await db.auditLog.findFirstOrThrow({
      where: { action: 'account.approved', targetId: userId },
    });
    expect(approval.actorId).toBe(admin.userId);
    expect(approval.requestId).toBe(approved.body.meta.requestId);
  });

  it('approving twice has no duplicate side effects', async () => {
    const pending = await createUser(db, { status: 'PENDING_APPROVAL' });

    const first = await asAdmin().post(`/registrations/${pending.id}/approve`);
    const second = await asAdmin().post(`/registrations/${pending.id}/approve`);
    expect(first.body.data.changed).toBe(true);
    expect(second.status).toBe(200);
    expect(second.body.data).toMatchObject({ changed: false, user: { status: 'ACTIVE' } });

    expect(await actionsFor(pending.id)).toEqual(['account.approved']);
    expect(await eventsFor(pending.id)).toEqual(['account.approved']);
  });

  it('approving at the same moment from two requests is applied once', async () => {
    const pending = await createUser(db, { status: 'PENDING_APPROVAL' });

    const results = await Promise.all(
      [1, 2, 3].map(() => asAdmin().post(`/registrations/${pending.id}/approve`)),
    );
    expect(results.map((res) => res.status)).toEqual([200, 200, 200]);
    expect(results.filter((res) => res.body.data.changed === true)).toHaveLength(1);
    expect(await actionsFor(pending.id)).toEqual(['account.approved']);
    expect(await eventsFor(pending.id)).toEqual(['account.approved']);
  });

  it('rejects with a reason, ends the waiting session and blocks sign-in', async () => {
    const phone = nextPhone();
    const waiting = (await verifyFor(api, phone)).body.data as {
      tokens: { accessToken: string };
      me: { user: { id: string } };
    };
    const userId = waiting.me.user.id;

    const missing = await asAdmin().post(`/registrations/${userId}/reject`, {});
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');

    const rejected = await asAdmin().post(`/registrations/${userId}/reject`, {
      reason: '  Duplicate registration.  ',
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data).toMatchObject({
      changed: true,
      user: { status: 'REJECTED', statusReason: 'Duplicate registration.' },
    });

    const afterwards = await request(api.app)
      .get('/api/v1/auth/registration-status')
      .set(...bearer(waiting.tokens.accessToken));
    expect(afterwards.status).toBe(401);
    expect(afterwards.body.error.code).toBe('SESSION_REVOKED');

    api.clock.advance(61_000);
    const again = await verifyFor(api, phone);
    expect(again.status).toBe(403);
    expect(again.body.error).toMatchObject({
      code: 'ACCOUNT_REJECTED',
      details: { reason: 'Duplicate registration.' },
    });

    const repeat = await asAdmin().post(`/registrations/${userId}/reject`, { reason: 'Again' });
    expect(repeat.body.data.changed).toBe(false);
    expect(await eventsFor(userId)).toEqual(['account.rejected', 'registration.submitted']);

    const rejections = await asAdmin().get('/registrations?status=REJECTED');
    expect(pluck(rejections, 'id')).toEqual([userId]);
  });

  it('can approve a rejected applicant to correct a mistake', async () => {
    const rejected = await createUser(db, { status: 'REJECTED' });
    const res = await asAdmin().post(`/registrations/${rejected.id}/approve`);
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ status: 'ACTIVE', statusReason: null });
    expect(await actionsFor(rejected.id)).toEqual(['account.approved']);
  });

  it('refuses transitions that make no sense', async () => {
    const active = await createUser(db);
    const suspended = await createUser(db, { status: 'SUSPENDED' });

    const reject = await asAdmin().post(`/registrations/${active.id}/reject`, { reason: 'Nope' });
    expect(reject.status).toBe(422);
    expect(reject.body.error).toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
      details: { from: 'ACTIVE', to: 'REJECTED' },
    });

    const approve = await asAdmin().post(`/registrations/${suspended.id}/approve`);
    expect(approve.status).toBe(422);
    expect(approve.body.error.message).toContain('Reactivate');

    const pending = await createUser(db, { status: 'PENDING_APPROVAL' });
    const suspend = await asAdmin().post(`/users/${pending.id}/suspend`);
    expect(suspend.status).toBe(422);
    expect(await db.auditLog.count()).toBe(0);
  });

  it('answers 404 for an unknown account and 400 for a malformed id', async () => {
    const unknown = await asAdmin().post(
      '/registrations/00000000-0000-7000-8000-000000000000/approve',
    );
    expect(unknown.status).toBe(404);
    expect((await asAdmin().post('/registrations/not-a-uuid/approve')).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------------------------

describe('account status', () => {
  it('suspension revokes the session, and the next request fails', async () => {
    const student = await createUser(db, { name: 'Liam Murphy' });
    const signedIn = await signIn(api, student.phoneE164);
    expect((await getMe(signedIn)).status).toBe(200);

    const res = await asAdmin().post(`/users/${student.id}/suspend`, {
      reason: 'Please contact the office',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      changed: true,
      user: { status: 'SUSPENDED', signedIn: false, activeSession: null },
    });

    const next = await getMe(signedIn);
    expect(next.status).toBe(401);
    expect(next.body.error).toMatchObject({
      code: 'SESSION_REVOKED',
      details: { reason: 'ACCOUNT_SUSPENDED' },
    });
    const session = await db.session.findUniqueOrThrow({ where: { id: signedIn.sessionId } });
    expect(session).toMatchObject({
      revocationReason: 'ACCOUNT_SUSPENDED',
      revokedById: admin.userId,
    });

    api.clock.advance(61_000);
    const blocked = await verifyFor(api, student.phoneE164);
    expect(blocked.body.error).toMatchObject({
      code: 'ACCOUNT_SUSPENDED',
      details: { reason: 'Please contact the office' },
    });

    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'account.suspended' } });
    expect(audit).toMatchObject({ actorId: admin.userId, targetId: student.id });
    expect(audit.metadata).toMatchObject({
      reason: 'Please contact the office',
      sessionsRevoked: 1,
    });
    expect(await eventsFor(student.id)).toEqual(['account.suspended']);
  });

  it('reactivates and deactivates, with an audit row for each change', async () => {
    const student = await createUser(db);

    await asAdmin().post(`/users/${student.id}/suspend`).expect(200);
    const reactivated = await asAdmin().post(`/users/${student.id}/reactivate`);
    expect(reactivated.body.data.user).toMatchObject({ status: 'ACTIVE', statusReason: null });
    expect((await asAdmin().post(`/users/${student.id}/reactivate`)).body.data.changed).toBe(false);

    const deactivated = await asAdmin().post(`/users/${student.id}/deactivate`, {
      reason: 'Finished the course',
    });
    expect(deactivated.body.data.user).toMatchObject({
      status: 'DEACTIVATED',
      statusReason: 'Finished the course',
    });
    const suspendDeactivated = await asAdmin().post(`/users/${student.id}/suspend`);
    expect(suspendDeactivated.status).toBe(422);

    await asAdmin().post(`/users/${student.id}/reactivate`).expect(200);
    const signedIn = await signIn(api, student.phoneE164);
    expect((await getMe(signedIn)).status).toBe(200);

    expect(await actionsFor(student.id)).toEqual([
      'account.deactivated',
      'account.reactivated',
      'account.reactivated',
      'account.suspended',
    ]);
    // Only suspension notifies (plan.md Phase 4); reactivation and deactivation do not.
    expect(await eventsFor(student.id)).toEqual(['account.suspended']);
  });

  it("won't let admins suspend or deactivate themselves", async () => {
    for (const action of ['suspend', 'deactivate']) {
      const res = await asAdmin().post(`/users/${admin.userId}/${action}`);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('SELF_ACTION_NOT_ALLOWED');
    }
    expect((await getMe(admin)).status).toBe(200);
  });

  it('keeps at least one active admin', async () => {
    // Only reachable through a race or a non-admin actor; call the service directly.
    const exAdmin = await createUser(db, { roles: ['ADMIN'], status: 'SUSPENDED' });
    await expect(
      api.services.admin.users.suspend(admin.userId, undefined, {
        userId: exAdmin.id,
        sessionId: '00000000-0000-7000-8000-000000000001',
      }),
    ).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    const still = await db.user.findUniqueOrThrow({ where: { id: admin.userId } });
    expect(still.status).toBe('ACTIVE');
    expect(await db.auditLog.count({ where: { targetId: admin.userId } })).toBe(0);
  });

  it('two admins suspending each other at once leave one admin standing', async () => {
    const other = await createUser(db, { roles: ['ADMIN'] });
    const otherAdmin = await signIn(api, other.phoneE164);

    const [first, second] = await Promise.all([
      asAdmin().post(`/users/${other.id}/suspend`),
      as(otherAdmin).post(`/users/${admin.userId}/suspend`),
    ]);
    expect([first.status, second.status]).toContain(200);
    expect([first.status, second.status].filter((status) => status === 200)).toHaveLength(1);

    const activeAdmins = await db.user.count({
      where: { status: 'ACTIVE', roles: { some: { role: { name: 'ADMIN' } } } },
    });
    expect(activeAdmins).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------

describe('users', () => {
  it('creates an active instructor who can then sign in', async () => {
    const phone = nextPhone();
    const local = `0${phone.slice(3, 7)} ${phone.slice(7)}`;
    const res = await asAdmin().post('/users', {
      phone: local,
      name: 'Sarah  O’Connor',
      roles: ['INSTRUCTOR', 'INSTRUCTOR'],
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      name: "Sarah O'Connor",
      phoneE164: phone,
      status: 'ACTIVE',
      roles: ['INSTRUCTOR'],
      phoneVerifiedAt: null,
      createdBy: { id: admin.userId, name: 'Alex Morgan' },
      roleAssignments: [{ role: 'INSTRUCTOR', assignedBy: { id: admin.userId } }],
    });
    const userId = res.body.data.id as string;

    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'user.created' } });
    expect(audit.after).toEqual({
      name: "Sarah O'Connor",
      status: 'ACTIVE',
      roles: ['INSTRUCTOR'],
    });
    expect(JSON.stringify(audit)).not.toContain(phone.slice(4));

    const instructor = await signIn(api, phone);
    expect(instructor.userId).toBe(userId);
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.phoneVerifiedAt).not.toBeNull();
  });

  it('refuses a duplicate or invalid phone number and an empty role list', async () => {
    const existing = await createUser(db);
    const duplicate = await asAdmin().post('/users', {
      phone: existing.phoneE164,
      name: 'Someone New',
      roles: ['STUDENT'],
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toMatchObject({
      code: 'ALREADY_EXISTS',
      details: { userId: existing.id },
    });

    const invalid = await asAdmin().post('/users', {
      phone: '12345',
      name: 'Someone New',
      roles: ['STUDENT'],
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('PHONE_INVALID');

    const noRoles = await asAdmin().post('/users', {
      phone: nextPhone(),
      name: 'Someone New',
      roles: [],
    });
    expect(noRoles.status).toBe(400);
    expect(await db.auditLog.count({ where: { action: 'user.created' } })).toBe(0);
  });

  it('edits the name and phone number; a new number must be verified again', async () => {
    const student = await createUser(db, { name: 'Old Name' });
    await signIn(api, student.phoneE164);
    const taken = await createUser(db);
    const newPhone = nextPhone();

    const clash = await asAdmin().patch(`/users/${student.id}`, { phone: taken.phoneE164 });
    expect(clash.status).toBe(409);

    const res = await asAdmin().patch(`/users/${student.id}`, {
      name: 'New Name',
      phone: newPhone,
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      name: 'New Name',
      phoneE164: newPhone,
      phoneVerifiedAt: null,
    });

    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'user.updated', targetId: student.id },
    });
    expect(audit.before).toMatchObject({ name: 'Old Name' });
    expect(audit.after).toMatchObject({ name: 'New Name' });
    const stored = JSON.stringify([audit.before, audit.after]);
    expect(stored).not.toContain(newPhone);
    expect(stored).not.toContain(student.phoneE164);

    const same = await asAdmin().patch(`/users/${student.id}`, { name: 'New Name' });
    expect(same.status).toBe(200);
    expect(await db.auditLog.count({ where: { action: 'user.updated' } })).toBe(1);

    expect((await asAdmin().patch(`/users/${student.id}`, {})).status).toBe(400);
  });

  it('searches, filters, sorts and pages the user list', async () => {
    await createUser(db, { name: 'Amelia Clarke', phone: '+447700900501' });
    await createUser(db, { name: 'Ben Clarkson', roles: ['INSTRUCTOR'], phone: '+447700900502' });
    await createUser(db, { name: 'Chloe Patel', status: 'SUSPENDED', phone: '+447700900503' });

    const names = async (query: string) =>
      ((await asAdmin().get(`/users?${query}`)).body.data as { name: string }[]).map(
        (user) => user.name,
      );

    expect(await names('q=CLARK&sort=name')).toEqual(['Amelia Clarke', 'Ben Clarkson']);
    expect(await names('q=07700%20900503')).toEqual(['Chloe Patel']);
    expect(await names('q=900502')).toEqual(['Ben Clarkson']);
    expect(await names('role=INSTRUCTOR')).toEqual(['Ben Clarkson']);
    expect(await names('status=SUSPENDED')).toEqual(['Chloe Patel']);
    expect(await names('sort=-name&pageSize=2')).toEqual(['Chloe Patel', 'Ben Clarkson']);

    const second = await asAdmin().get('/users?sort=name&pageSize=2&page=2');
    expect(second.body.meta).toMatchObject({ page: 2, pageSize: 2, total: 4, totalPages: 2 });
    // Alex Morgan (the admin) and Amelia Clarke are on page 1.
    expect(pluck(second, 'name')).toEqual(['Ben Clarkson', 'Chloe Patel']);

    expect((await asAdmin().get('/users?sort=phoneE164')).status).toBe(400);
    expect((await asAdmin().get('/users?pageSize=500')).status).toBe(400);
  });

  it('shows who is signed in', async () => {
    const student = await createUser(db, { name: 'Signed In' });
    await signIn(api, student.phoneE164);
    const list = await asAdmin().get('/users?q=signed');
    expect(list.body.data[0]).toMatchObject({ signedIn: true });

    const detail = await asAdmin().get(`/users/${student.id}`);
    expect(detail.body.data.activeSession).toMatchObject({
      active: true,
      scope: 'FULL',
      device: { platform: 'ANDROID', model: 'Pixel 8' },
    });
  });
});

// ---------------------------------------------------------------------------------------------

describe('roles', () => {
  it('assigns and removes roles, once each, with audit rows', async () => {
    const student = await createUser(db);

    const added = await asAdmin().put(`/users/${student.id}/roles/INSTRUCTOR`);
    expect(added.body.data).toMatchObject({
      changed: true,
      user: { roles: ['INSTRUCTOR', 'STUDENT'] },
    });
    expect((await asAdmin().put(`/users/${student.id}/roles/INSTRUCTOR`)).body.data.changed).toBe(
      false,
    );

    const removed = await asAdmin().delete(`/users/${student.id}/roles/STUDENT`);
    expect(removed.body.data).toMatchObject({ changed: true, user: { roles: ['INSTRUCTOR'] } });
    expect((await asAdmin().delete(`/users/${student.id}/roles/STUDENT`)).body.data.changed).toBe(
      false,
    );

    const last = await asAdmin().delete(`/users/${student.id}/roles/INSTRUCTOR`);
    expect(last.status).toBe(422);
    expect(last.body.error.code).toBe('UNPROCESSABLE');

    expect(await actionsFor(student.id)).toEqual(['role.assigned', 'role.removed']);
    const assigned = await db.auditLog.findFirstOrThrow({ where: { action: 'role.assigned' } });
    expect(assigned).toMatchObject({
      before: { roles: ['STUDENT'] },
      after: { roles: ['INSTRUCTOR', 'STUDENT'] },
    });
  });

  it("won't let admins remove their own admin role", async () => {
    const res = await asAdmin().delete(`/users/${admin.userId}/roles/ADMIN`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SELF_ACTION_NOT_ALLOWED');
  });

  it('rejects an unknown role name', async () => {
    const student = await createUser(db);
    expect((await asAdmin().put(`/users/${student.id}/roles/OWNER`)).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------------------------

describe('sessions', () => {
  it('revokes a lost device so the person can sign in elsewhere (D4)', async () => {
    const student = await createUser(db);
    const lost = await signIn(api, student.phoneE164);

    api.clock.advance(61_000);
    const elsewhere = await verifyFor(api, student.phoneE164, { platform: 'IOS' });
    expect(elsewhere.body.error.code).toBe('ACTIVE_SESSION_EXISTS');

    const active = await asAdmin().get('/sessions');
    const ids = (active.body.data as { id: string }[]).map((session) => session.id);
    expect(ids).toContain(lost.sessionId);
    expect(ids).toContain(admin.sessionId);

    const revoked = await asAdmin().post(`/sessions/${lost.sessionId}/revoke`);
    expect(revoked.status).toBe(200);
    expect(revoked.body.data).toMatchObject({
      changed: true,
      session: {
        active: false,
        revocationReason: 'ADMIN_REVOKED',
        revokedBy: { id: admin.userId },
        user: { id: student.id },
      },
    });

    const next = await getMe(lost);
    expect(next.status).toBe(401);
    expect(next.body.error).toMatchObject({
      code: 'SESSION_REVOKED',
      details: { reason: 'ADMIN_REVOKED' },
    });

    const again = await asAdmin().post(`/sessions/${lost.sessionId}/revoke`);
    expect(again.body.data.changed).toBe(false);
    expect(await actionsFor(lost.sessionId)).toEqual(['session.revoked']);

    const replacement = await signIn(api, student.phoneE164);
    expect(replacement.sessionId).not.toBe(lost.sessionId);

    const history = await asAdmin().get(`/users/${student.id}/sessions`);
    expect(pluck(history, 'active')).toEqual([true, false]);
  });

  it("won't revoke the admin's own current session", async () => {
    const res = await asAdmin().post(`/sessions/${admin.sessionId}/revoke`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SELF_ACTION_NOT_ALLOWED');
  });

  it('filters by status and platform', async () => {
    const student = await createUser(db);
    const signedIn = await signIn(api, student.phoneE164);
    await asAdmin().post(`/users/${student.id}/suspend`).expect(200);

    const active = await asAdmin().get('/sessions');
    expect(pluck(active, 'id')).toEqual([admin.sessionId]);
    const all = await asAdmin().get('/sessions?status=all');
    expect(all.body.meta.total).toBe(2);
    expect((await asAdmin().get(`/sessions?status=all&userId=${student.id}`)).body.data).toEqual([
      expect.objectContaining({ id: signedIn.sessionId, revocationReason: 'ACCOUNT_SUSPENDED' }),
    ]);
    expect((await asAdmin().get('/sessions?platform=IOS')).body.data).toEqual([]);
    expect(
      (await asAdmin().get('/users/00000000-0000-7000-8000-000000000000/sessions')).status,
    ).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------

describe('activity log and dashboard', () => {
  it('filters the audit log and names the people involved', async () => {
    const pending = await createUser(db, { status: 'PENDING_APPROVAL', name: 'Jack Thompson' });
    const student = await createUser(db, { name: 'Emily Davies' });
    await asAdmin().post(`/registrations/${pending.id}/approve`).expect(200);
    await asAdmin().put(`/users/${student.id}/roles/INSTRUCTOR`).expect(200);
    await asAdmin().post(`/users/${student.id}/suspend`).expect(200);

    const all = await asAdmin().get('/audit-logs');
    expect(all.status).toBe(200);
    expect(all.body.meta.total).toBe(3);
    expect(all.body.data[0]).toMatchObject({
      actor: { id: admin.userId, name: 'Alex Morgan' },
      targetType: 'user',
    });

    const accounts = await asAdmin().get('/audit-logs?action=account.*');
    expect(pluck(accounts, 'action').sort()).toEqual(['account.approved', 'account.suspended']);
    const exact = await asAdmin().get('/audit-logs?action=role.assigned,account.approved');
    expect(exact.body.meta.total).toBe(2);

    const about = await asAdmin().get(`/audit-logs?targetType=user&targetId=${pending.id}`);
    expect(about.body.data).toEqual([
      expect.objectContaining({ action: 'account.approved', targetName: 'Jack Thompson' }),
    ]);
    expect((await asAdmin().get(`/audit-logs?actorId=${admin.userId}`)).body.meta.total).toBe(3);

    const future = encodeURIComponent('2099-01-01T00:00:00.000Z');
    expect((await asAdmin().get(`/audit-logs?from=${future}`)).body.meta.total).toBe(0);
    expect((await asAdmin().get(`/audit-logs?to=${future}`)).body.meta.total).toBe(3);

    expect((await asAdmin().get('/audit-logs?action=DROP TABLE')).status).toBe(400);
  });

  it('counts users, pending registrations and signed-in sessions', async () => {
    await createUser(db, { status: 'PENDING_APPROVAL' });
    await createUser(db, { status: 'PENDING_APPROVAL' });
    await createUser(db, { roles: ['INSTRUCTOR'] });
    await createUser(db, { status: 'SUSPENDED' });
    await createUser(db);

    const res = await asAdmin().get('/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      pendingRegistrations: 2,
      usersByStatus: {
        PENDING_APPROVAL: 2,
        ACTIVE: 3,
        REJECTED: 0,
        SUSPENDED: 1,
        DEACTIVATED: 0,
      },
      activeUsersByRole: { ADMIN: 1, INSTRUCTOR: 1, STUDENT: 1 },
      activeSessions: 1,
    });
  });
});
