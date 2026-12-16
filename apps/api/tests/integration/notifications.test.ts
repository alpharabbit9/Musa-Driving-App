import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { runCleanup } from '../../src/jobs/cleanup.js';
import { FakeObjectStorage } from '../helpers/fake-storage.js';
import { dispatchOutboxEvent } from '../../src/modules/notifications/outbox-dispatcher.js';
import {
  RetryablePushError,
  sendPushDelivery,
} from '../../src/modules/notifications/push-sender.js';
import { ensureUpcomingReminders } from '../../src/modules/notifications/reminders.js';
import {
  bearer,
  buildApi,
  signIn,
  verifyFor,
  type SignedIn,
  type TestApi,
} from '../helpers/api.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';
import { TestWorker } from '../helpers/worker.js';

/**
 * plan.md Phase 7: notifications, reminders, announcements and platform settings, through the
 * real API, the worker's handlers and PostgreSQL. BullMQ and FCM are in-memory stand-ins
 * (tests/helpers/worker.ts). The clock starts at 2026-12-08T10:00Z (10:00 in London, GMT).
 *
 * Exit criterion: a student gets a reminder before class and a push when it's cancelled;
 * duplicate reminders don't happen.
 */

let db: Database;
let api: TestApi;
let worker: TestWorker;
let admin: SignedIn;
let instructor: SignedIn;
let student: SignedIn;
let otherStudent: SignedIn;
let groupId: string;
let otherGroupId: string;

const STUDENT_TOKEN = 'fcm-token-student-'.padEnd(40, 'a');
const INSTRUCTOR_TOKEN = 'fcm-token-instructor-'.padEnd(40, 'b');
const OTHER_TOKEN = 'fcm-token-other-student-'.padEnd(40, 'c');

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

async function person(roles: ('STUDENT' | 'INSTRUCTOR' | 'ADMIN')[], name: string) {
  const user = await createUser(db, { roles, name });
  return signIn(api, user.phoneE164);
}

type Method = 'get' | 'post' | 'patch';

function call(who: SignedIn | string, method: Method, path: string, body?: object) {
  const token = typeof who === 'string' ? who : who.accessToken;
  const req = request(api.app)
    [method](`/api/v1${path}`)
    .set(...bearer(token));
  return body ? req.send(body) : req;
}

const as = (who: SignedIn | string) => ({
  get: (path: string) => call(who, 'get', path),
  post: (path: string, body?: object) => call(who, 'post', path, body),
  patch: (path: string, body: object) => call(who, 'patch', path, body),
});

function setLondonTime(hhmm: string, day = '2026-12-08'): void {
  const target = new Date(`${day}T${hhmm}:00.000Z`).getTime();
  api.clock.advance(target - api.clock.now().getTime());
}

async function registerToken(who: SignedIn | string, token: string) {
  const res = await as(who).post('/notifications/push-tokens', { token, platform: 'ANDROID' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function schedule(overrides: Record<string, unknown> = {}) {
  const res = await as(instructor).post('/meetings', {
    groupId,
    title: 'Road signs and markings',
    type: 'SCHEDULED',
    startsAtLocal: '2026-12-08T18:00',
    durationMinutes: 90,
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    id: res.body.data.meeting.id as string,
    code: res.body.data.joinCode.code as string,
  };
}

async function notificationsOf(who: SignedIn) {
  const res = await as(who).get('/notifications?pageSize=100');
  expect(res.status).toBe(200);
  return res.body as {
    data: { id: string; type: string; title: string; body: string; meetingId: string | null }[];
    meta: { unread: number; total: number };
  };
}

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db, { env: { ACCESS_TOKEN_TTL_SECONDS: 7 * 24 * 3600 } });
  worker = new TestWorker(db, api);
  admin = await person(['ADMIN'], 'Alex Morgan');
  instructor = await person(['INSTRUCTOR'], 'Priya Shah');
  student = await person(['STUDENT'], 'Amelia Clarke');
  otherStudent = await person(['STUDENT'], 'Noah Patel');

  groupId = (await as(admin).post('/groups', { name: 'Evenings' })).body.data.id;
  otherGroupId = (await as(admin).post('/groups', { name: 'Weekends' })).body.data.id;
  await as(admin).post(`/groups/${groupId}/instructors`, { instructorId: instructor.userId });
  await as(admin).post(`/groups/${groupId}/enrollments`, { studentId: student.userId });
  await as(admin).post(`/groups/${otherGroupId}/enrollments`, { studentId: otherStudent.userId });
  // Setting up the groups produced outbox events too (enrolment, assignment); nothing to send.
  await worker.drain();

  await registerToken(student, STUDENT_TOKEN);
  await registerToken(instructor, INSTRUCTOR_TOKEN);
  await registerToken(otherStudent, OTHER_TOKEN);
});

describe('exit criterion: reminders and cancellation pushes', () => {
  it('reminds a student before class, pushes the cancellation, and never reminds twice', async () => {
    const { id, code } = await schedule();
    await worker.drain();

    // Told about the new class (the instructor who scheduled it is not told about their own).
    const scheduled = worker.push.to(STUDENT_TOKEN);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toMatchObject({
      title: 'New class: Road signs and markings',
      body: 'Tue 8 Dec, 18:00–19:30 (UK time) · Evenings',
      data: { type: 'meeting.scheduled', meetingId: id },
    });
    expect(worker.push.to(INSTRUCTOR_TOKEN)).toHaveLength(0);
    expect(worker.push.to(OTHER_TOKEN)).toHaveLength(0);

    // Default reminders are 24 hours and 1 hour before; the 24-hour one has already passed.
    expect(worker.reminders.forMeeting(id).map((job) => job.offsetMinutes)).toEqual([60]);
    expect(worker.reminders.forMeeting(id)[0]?.runAt.toISOString()).toBe(
      '2026-12-08T17:00:00.000Z',
    );

    setLondonTime('16:59');
    expect(await worker.fireDueReminders()).toBe(0);

    setLondonTime('17:00');
    const job = worker.reminders.forMeeting(id)[0];
    expect(await worker.fireDueReminders()).toBe(2); // the student and the host
    const reminders = worker.push.sent.filter((m) => m.data['type'] === 'meeting.reminder');
    expect(reminders.map((m) => m.token).sort()).toEqual([INSTRUCTOR_TOKEN, STUDENT_TOKEN].sort());
    expect(reminders[0]).toMatchObject({
      title: 'Class reminder: Road signs and markings',
      body: 'Today at 18:00 (UK time) · Evenings',
    });

    // The same job running again (a BullMQ retry, a duplicate) and the sweep change nothing.
    if (!job) throw new Error('no reminder job');
    expect(await worker.fire(job)).toBe(0);
    await worker.sweep();
    expect(worker.reminders.forMeeting(id)).toHaveLength(0);
    await worker.sendPushes();
    expect(worker.push.sent.filter((m) => m.data['type'] === 'meeting.reminder')).toHaveLength(2);
    expect(
      await db.notification.count({ where: { type: 'meeting.reminder', userId: student.userId } }),
    ).toBe(1);

    // Cancelled before it starts: the student gets a push; the instructor who cancelled doesn't.
    setLondonTime('17:10');
    expect((await as(instructor).post(`/meetings/${id}/cancel`, { reason: 'Ill' })).status).toBe(
      200,
    );
    await worker.drain();
    const cancelled = worker.push.to(STUDENT_TOKEN).at(-1);
    expect(cancelled).toMatchObject({
      title: 'Class cancelled: Road signs and markings',
      data: { type: 'meeting.cancelled', meetingId: id },
    });
    expect(cancelled?.body).not.toContain('Ill'); // the reason stays in the app
    expect(worker.push.to(INSTRUCTOR_TOKEN).map((m) => m.data['type'])).toEqual([
      'meeting.reminder',
    ]);

    // Nothing sent anywhere contains the join code.
    for (const message of worker.push.sent) {
      expect(JSON.stringify(message)).not.toContain(code);
      expect(JSON.stringify(message)).not.toContain(code.replace('-', ''));
    }
    const stored = await db.notification.findMany({
      select: { title: true, body: true, data: true },
    });
    expect(JSON.stringify(stored)).not.toContain(code);

    // In the app: newest first, unread count for the badge.
    const list = await notificationsOf(student);
    expect(list.data.map((n) => n.type)).toEqual([
      'meeting.cancelled',
      'meeting.reminder',
      'meeting.scheduled',
    ]);
    expect(list.meta.unread).toBe(3);
  });

  it('moves the reminders when a class is rescheduled, and a stale job does nothing', async () => {
    const { id } = await schedule({ startsAtLocal: '2026-12-10T18:00' });
    await worker.drain();
    const before = worker.reminders.forMeeting(id);
    expect(before.map((job) => job.runAt.toISOString())).toEqual([
      '2026-12-09T18:00:00.000Z',
      '2026-12-10T17:00:00.000Z',
    ]);

    const moved = await as(instructor).patch(`/meetings/${id}`, {
      startsAtLocal: '2026-12-11T19:00',
    });
    expect(moved.status).toBe(200);
    await worker.drain();
    expect(worker.reminders.forMeeting(id).map((job) => job.runAt.toISOString())).toEqual([
      '2026-12-10T19:00:00.000Z',
      '2026-12-11T18:00:00.000Z',
    ]);
    expect(worker.push.to(STUDENT_TOKEN).at(-1)).toMatchObject({
      title: 'Class time changed: Road signs and markings',
      body: 'Now Fri 11 Dec, 19:00–20:30 (UK time) · Evenings',
    });

    // A job for the old time that fires anyway (it was already running) is ignored.
    const stale = before[0];
    if (!stale) throw new Error('no job');
    setLondonTime('18:00', '2026-12-09');
    expect(await worker.fire(stale)).toBe(0);

    // A title-only change is not a reschedule: no push.
    const pushes = worker.push.sent.length;
    await as(instructor).patch(`/meetings/${id}`, { title: 'Hazard perception' });
    await worker.drain();
    expect(worker.push.sent.length).toBe(pushes);
  });

  it('tells the group when an instant class starts, but not other groups', async () => {
    const res = await as(instructor).post('/meetings', {
      groupId,
      title: 'Quick revision',
      type: 'INSTANT',
      durationMinutes: 30,
    });
    expect(res.status).toBe(201);
    await worker.drain();
    const endsAt = new Date(res.body.data.meeting.endsAt as string);
    const until = `${endsAt.getUTCHours().toString().padStart(2, '0')}:${endsAt.getUTCMinutes().toString().padStart(2, '0')}`;
    expect(worker.push.to(STUDENT_TOKEN)).toEqual([
      expect.objectContaining({
        title: 'Class started: Quick revision',
        body: `Evenings has a class now, until ${until} (UK time).`, // GMT: London = UTC
      }),
    ]);
    expect(worker.push.to(OTHER_TOKEN)).toHaveLength(0);
    expect(worker.reminders.forMeeting(res.body.data.meeting.id as string)).toHaveLength(0);
  });
});

describe('outbox dispatch is idempotent', () => {
  it('handles a duplicated or concurrent event once', async () => {
    await schedule();
    const eventId = api.published.at(-1);
    if (!eventId) throw new Error('no event');
    const results = await Promise.all([
      dispatchOutboxEvent(worker.deps, eventId),
      dispatchOutboxEvent(worker.deps, eventId),
      dispatchOutboxEvent(worker.deps, eventId),
    ]);
    expect(results.filter((r) => r === 'DISPATCHED')).toHaveLength(1);
    expect(results.filter((r) => r === 'ALREADY_DONE')).toHaveLength(2);
    expect(await dispatchOutboxEvent(worker.deps, eventId)).toBe('ALREADY_DONE');
    expect(await db.notification.count({ where: { type: 'meeting.scheduled' } })).toBe(1);
    const event = await db.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(event).toMatchObject({ status: 'DISPATCHED', attempts: 1 });
  });

  it('the sweep re-queues an event whose fast path was lost, and a push left pending', async () => {
    await schedule();
    api.published.pop(); // the after-commit enqueue never happened
    expect(worker.push.sent).toHaveLength(0);

    const swept = await worker.sweep();
    expect(swept.outboxEvents).toBe(1);
    await worker.drain();
    expect(worker.push.to(STUDENT_TOKEN)).toHaveLength(1);

    // A delivery whose push job was lost is found once it is a few minutes old.
    const delivery = await db.notificationDelivery.findFirstOrThrow({ where: { status: 'SENT' } });
    // Row times come from the database clock; pin this one to the test clock.
    await db.notificationDelivery.update({
      where: { id: delivery.id },
      data: { status: 'PENDING', sentAt: null, createdAt: api.clock.now() },
    });
    expect((await worker.sweep()).pushDeliveries).toBe(0);
    api.clock.advance(6 * 60_000);
    expect((await worker.sweep()).pushDeliveries).toBe(1);
    await worker.sendPushes();
    expect(worker.push.to(STUDENT_TOKEN)).toHaveLength(2);
  });

  it('marks an event FAILED after its last attempt, so the sweep stops retrying it', async () => {
    const event = await db.outboxEvent.create({
      data: {
        type: 'meeting.created',
        aggregateType: 'meeting',
        aggregateId: 'x',
        payload: { meetingId: 'not-a-uuid' },
      },
    });
    await expect(
      dispatchOutboxEvent(worker.deps, event.id, { finalAttempt: false }),
    ).rejects.toThrow();
    expect(await db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({
      status: 'PENDING',
      attempts: 1,
    });
    await expect(
      dispatchOutboxEvent(worker.deps, event.id, { finalAttempt: true }),
    ).rejects.toThrow();
    const failed = await db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(failed.status).toBe('FAILED');
    expect(failed.lastError).toBeTruthy();
    expect((await worker.sweep()).outboxEvents).toBe(0);
  });
});

describe('push delivery', () => {
  it('drops a token FCM says is dead, and never uses it again', async () => {
    worker.push.answers = [
      { ok: false, error: 'UNREGISTERED', invalidToken: true, retryable: false },
    ];
    await schedule();
    await worker.drain();
    const delivery = await db.notificationDelivery.findFirstOrThrow({
      where: { pushToken: { token: STUDENT_TOKEN } },
    });
    expect(delivery).toMatchObject({ status: 'FAILED', errorCode: 'UNREGISTERED' });
    const token = await db.pushToken.findUniqueOrThrow({ where: { token: STUDENT_TOKEN } });
    expect(token.invalidatedAt).not.toBeNull();

    await schedule({ title: 'Second class', startsAtLocal: '2026-12-09T18:00' });
    await worker.drain();
    expect(worker.push.to(STUDENT_TOKEN)).toHaveLength(0);
    const latest = await db.notification.findFirstOrThrow({
      where: { userId: student.userId, title: 'New class: Second class' },
      include: { deliveries: true },
    });
    expect(latest.deliveries).toEqual([
      expect.objectContaining({ status: 'SKIPPED', errorCode: 'NO_DEVICE' }),
    ]);
  });

  it('retries a provider outage and records FAILED after the last attempt', async () => {
    const outage = {
      ok: false,
      error: 'UNAVAILABLE',
      invalidToken: false,
      retryable: true,
    } as const;
    worker.push.answers = [outage, outage];
    await schedule();
    await worker.drain().catch(() => undefined);
    const delivery = await db.notificationDelivery.findFirstOrThrow({
      where: { pushToken: { token: STUDENT_TOKEN } },
    });
    const deps = { db, logger: silentLogger, push: worker.push, now: api.clock.now };
    // The first attempt (in drain) used the default finalAttempt: true. Reset and replay.
    await db.notificationDelivery.update({
      where: { id: delivery.id },
      data: { status: 'PENDING', attempt: 0, errorCode: null },
    });
    worker.push.answers = [outage, outage];
    await expect(sendPushDelivery(deps, delivery.id, { finalAttempt: false })).rejects.toThrow(
      RetryablePushError,
    );
    expect(await sendPushDelivery(deps, delivery.id, { finalAttempt: true })).toBe('FAILED');
    expect(
      await db.notificationDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).toMatchObject({ status: 'FAILED', attempt: 2, errorCode: 'UNAVAILABLE' });
    expect(await sendPushDelivery(deps, delivery.id)).toBe('ALREADY_DONE');
  });

  it('respects push preferences but keeps the in-app notification', async () => {
    const prefs = await as(student).patch('/notifications/preferences', { classChanges: false });
    expect(prefs.status).toBe(200);
    expect(prefs.body.data).toEqual({
      classReminders: true,
      classChanges: false,
      announcements: true,
    });
    await schedule();
    await worker.drain();
    expect(worker.push.to(STUDENT_TOKEN)).toHaveLength(0);
    const list = await notificationsOf(student);
    expect(list.data.map((n) => n.type)).toEqual(['meeting.scheduled']);
    const delivery = await db.notificationDelivery.findFirstOrThrow({
      where: { notification: { userId: student.userId } },
    });
    expect(delivery).toMatchObject({ status: 'SKIPPED', errorCode: 'MUTED' });

    // Reminders are a separate switch, still on.
    setLondonTime('17:00');
    await worker.fireDueReminders();
    expect(worker.push.to(STUDENT_TOKEN).map((m) => m.data['type'])).toEqual(['meeting.reminder']);
  });

  it('stops pushing to a phone once it signs out', async () => {
    expect((await as(student).post('/auth/logout')).status).toBe(204);
    await schedule();
    await worker.drain();
    expect(worker.push.to(STUDENT_TOKEN)).toHaveLength(0);
  });

  it('stops pushing to a phone whose session has run out', async () => {
    await db.session.updateMany({
      where: { userId: student.userId },
      data: { expiresAt: new Date(api.clock.now().getTime() - 1) },
    });
    // The phone finds out when it next asks for a new token.
    const refresh = await request(api.app)
      .post('/api/v1/auth/session/refresh')
      .send({ refreshToken: student.refreshToken });
    expect(refresh.status).toBe(401);
    await schedule();
    await worker.drain();
    expect(worker.push.to(STUDENT_TOKEN)).toHaveLength(0);
  });

  it('moves a token to whoever signs in on that phone next', async () => {
    // Noah signs in on Amelia's phone (same FCM token, new account).
    await registerToken(otherStudent, STUDENT_TOKEN);
    await schedule();
    await worker.drain();
    expect(worker.push.to(STUDENT_TOKEN)).toHaveLength(0); // Noah isn't in this group
    const token = await db.pushToken.findUniqueOrThrow({ where: { token: STUDENT_TOKEN } });
    expect(token.userId).toBe(otherStudent.userId);
  });
});

describe('account notices', () => {
  it('pushes "approved" to someone waiting for approval', async () => {
    const applicant = await createUser(db, { status: 'PENDING_APPROVAL', name: 'Ella Brown' });
    api.clock.advance(61_000);
    const verified = await verifyFor(api, applicant.phoneE164);
    expect(verified.status).toBe(200);
    const pendingToken = verified.body.data.tokens.accessToken as string;
    const applicantPush = 'fcm-token-applicant-'.padEnd(40, 'd');

    // A waiting applicant may register a token, but can't read the notification list.
    await registerToken(pendingToken, applicantPush);
    expect((await as(pendingToken).get('/notifications')).status).toBe(403);

    expect((await as(admin).post(`/admin/registrations/${applicant.id}/approve`)).status).toBe(200);
    await worker.drain();
    expect(worker.push.to(applicantPush)).toEqual([
      expect.objectContaining({
        title: 'You’re approved',
        data: expect.objectContaining({ type: 'account.approved' }),
      }),
    ]);
    // Admins hear about new registrations (this one existed before the test drained).
    const adminTypes = (await notificationsOf(admin)).data.map((n) => n.type);
    expect(adminTypes).not.toContain('account.approved');
  });

  it('tells admins about a new registration and a person about their suspension', async () => {
    const adminPush = 'fcm-token-admin-'.padEnd(40, 'e');
    await registerToken(admin, adminPush);
    api.clock.advance(61_000);
    const res = await verifyFor(api, '+447700900999');
    expect(res.status).toBe(200);
    await worker.drain();
    expect(worker.push.to(adminPush)).toEqual([
      expect.objectContaining({
        title: 'New registration',
        body: 'Someone is waiting for approval.',
      }),
    ]);

    const suspended = await as(admin).post(`/admin/users/${otherStudent.userId}/suspend`, {
      reason: 'Unpaid fees',
    });
    expect(suspended.status).toBe(200);
    await worker.drain();
    // The session ended, but the phone still gets the notice that explains why.
    expect(worker.push.to(OTHER_TOKEN)).toEqual([
      expect.objectContaining({ title: 'Account suspended' }),
    ]);
    expect(JSON.stringify(worker.push.sent)).not.toContain('Unpaid');
  });
});

describe('the notification list', () => {
  it('shows only the caller’s own, and marks them read', async () => {
    await schedule();
    await worker.drain();
    const [mine] = (await notificationsOf(student)).data;
    if (!mine) throw new Error('no notification');
    expect((await notificationsOf(otherStudent)).data).toHaveLength(0);

    expect((await as(otherStudent).post(`/notifications/${mine.id}/read`)).status).toBe(404);
    const read = await as(student).post(`/notifications/${mine.id}/read`);
    expect(read.status).toBe(200);
    expect(read.body.data.readAt).not.toBeNull();
    const again = await as(student).post(`/notifications/${mine.id}/read`);
    expect(again.body.data.readAt).toBe(read.body.data.readAt);

    expect((await as(student).get('/notifications/unread-count')).body.data).toEqual({ unread: 0 });
    await schedule({ title: 'Another', startsAtLocal: '2026-12-09T18:00' });
    await schedule({ title: 'And another', startsAtLocal: '2026-12-10T18:00' });
    await worker.drain();
    expect((await as(student).get('/notifications?unread=true')).body.data).toHaveLength(2);
    expect((await as(student).post('/notifications/read-all')).body.data).toEqual({ updated: 2 });
    expect((await notificationsOf(student)).meta.unread).toBe(0);
  });

  it('rejects a malformed push token and lets the owner unregister theirs', async () => {
    const bad = await as(student).post('/notifications/push-tokens', {
      token: 'short',
      platform: 'ANDROID',
    });
    expect(bad.status).toBe(400);
    // Someone else's token can't be unregistered by another account.
    await as(otherStudent).post('/notifications/push-tokens/unregister', { token: STUDENT_TOKEN });
    expect(
      (await db.pushToken.findUniqueOrThrow({ where: { token: STUDENT_TOKEN } })).invalidatedAt,
    ).toBeNull();
    expect(
      (await as(student).post('/notifications/push-tokens/unregister', { token: STUDENT_TOKEN }))
        .status,
    ).toBe(204);
    expect(
      (await db.pushToken.findUniqueOrThrow({ where: { token: STUDENT_TOKEN } })).invalidatedAt,
    ).not.toBeNull();
  });
});

describe('announcements (A7)', () => {
  it('reaches only the chosen group, with delivery status', async () => {
    const sent = await as(admin).post('/admin/announcements', {
      title: '  Room change  ',
      body: 'Tonight’s class is in room 2.',
      audience: 'GROUP',
      groupId,
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body.data).toMatchObject({
      title: 'Room change',
      audience: 'GROUP',
      group: { id: groupId, name: 'Evenings' },
      dispatchedAt: null,
      stats: { recipients: 0 },
    });
    await worker.drain();

    expect(worker.push.to(STUDENT_TOKEN)).toEqual([
      expect.objectContaining({ title: 'Room change', body: 'Tonight’s class is in room 2.' }),
    ]);
    expect(worker.push.to(INSTRUCTOR_TOKEN)).toHaveLength(1);
    expect(worker.push.to(OTHER_TOKEN)).toHaveLength(0);

    const detail = await as(admin).get(`/admin/announcements/${sent.body.data.id as string}`);
    expect(detail.body.data.stats).toEqual({
      recipients: 2,
      read: 0,
      pushed: 2,
      pending: 0,
      failed: 0,
      noPush: 0,
    });
    expect(detail.body.data.dispatchedAt).not.toBeNull();
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'announcement.sent' } });
    expect(audit.actorId).toBe(admin.userId);
  });

  it('goes to active accounts only, and counts people without a phone', async () => {
    await createUser(db, { status: 'SUSPENDED', name: 'Suspended Sam' });
    await createUser(db, { status: 'PENDING_APPROVAL', name: 'Waiting Will' });
    await as(otherStudent).patch('/notifications/preferences', { announcements: false });
    const sent = await as(admin).post('/admin/announcements', {
      title: 'Closed on Friday',
      body: 'No classes this Friday.',
      audience: 'STUDENTS',
    });
    await worker.drain();
    const { stats } = (await as(admin).get(`/admin/announcements/${sent.body.data.id as string}`))
      .body.data as { stats: Record<string, number> };
    expect(stats).toMatchObject({ recipients: 2, pushed: 1, noPush: 1 });

    const list = await as(admin).get('/admin/announcements');
    expect(list.body.meta.total).toBe(1);
    const summary = await as(admin).get('/admin/notifications/summary');
    expect(summary.body.data).toMatchObject({ activeDevices: 3 });
    expect(summary.body.data.last7Days.pushSent).toBeGreaterThanOrEqual(1);
  });

  it('is admin-only and validates the audience', async () => {
    const body = { title: 'Hello', body: 'Hi all', audience: 'EVERYONE' };
    expect((await as(instructor).post('/admin/announcements', body)).status).toBe(403);
    expect(
      (await as(admin).post('/admin/announcements', { ...body, audience: 'GROUP' })).status,
    ).toBe(400);
    expect((await as(admin).post('/admin/announcements', { ...body, groupId })).status).toBe(400);
    await as(admin).post(`/groups/${otherGroupId}/archive`);
    expect(
      (
        await as(admin).post('/admin/announcements', {
          ...body,
          audience: 'GROUP',
          groupId: otherGroupId,
        })
      ).status,
    ).toBe(422);
  });
});

describe('platform settings (A5)', () => {
  it('starts with the defaults and saves validated, audited changes', async () => {
    const initial = await as(admin).get('/admin/settings');
    expect(initial.status).toBe(200);
    expect(initial.body.data.values).toEqual({
      attendanceThresholdPercent: null,
      reminderOffsetsMinutes: [1440, 60],
      meetingCapacityDefault: 150,
      videoEnabled: false,
      notificationRetentionDays: 365,
      sessionRetentionDays: 90,
      securityEventRetentionDays: 365,
      rejectedAccountRetentionDays: 180,
    });
    expect(initial.body.data.videoAvailable).toBe(false);

    const saved = await as(admin).patch('/admin/settings', {
      attendanceThresholdPercent: 75,
      reminderOffsetsMinutes: [15, 120],
      meetingCapacityDefault: 40,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.data.values).toMatchObject({
      attendanceThresholdPercent: 75,
      reminderOffsetsMinutes: [120, 15],
      meetingCapacityDefault: 40,
    });
    expect(saved.body.data.updated.meetingCapacityDefault.by).toEqual({
      id: admin.userId,
      name: 'Alex Morgan',
    });
    const audits = await db.auditLog.findMany({ where: { action: 'platform_setting.updated' } });
    expect(audits.map((a) => a.targetId).sort()).toEqual([
      'attendanceThresholdPercent',
      'meetingCapacityDefault',
      'reminderOffsetsMinutes',
    ]);

    // Saving the same values again changes nothing.
    await as(admin).patch('/admin/settings', { meetingCapacityDefault: 40 });
    expect(await db.auditLog.count({ where: { action: 'platform_setting.updated' } })).toBe(3);

    // Classes use the new default capacity.
    const { id } = await schedule();
    const detail = await as(instructor).get(`/meetings/${id}`);
    expect(detail.body.data.settings.effectiveCapacity).toBe(40);
  });

  it('refuses values out of bounds, video before it exists, and non-admins', async () => {
    for (const body of [
      { attendanceThresholdPercent: 0 },
      { attendanceThresholdPercent: 101 },
      { reminderOffsetsMinutes: [60, 60] },
      { reminderOffsetsMinutes: [1, 60] },
      { reminderOffsetsMinutes: [10, 20, 30, 40] },
      { meetingCapacityDefault: 0 },
      { unknown: true },
    ]) {
      expect((await as(admin).patch('/admin/settings', body)).status, JSON.stringify(body)).toBe(
        400,
      );
    }
    const video = await as(admin).patch('/admin/settings', { videoEnabled: true });
    expect(video.status).toBe(422);
    expect((await as(instructor).get('/admin/settings')).status).toBe(403);
    expect((await as(student).patch('/admin/settings', { videoEnabled: false })).status).toBe(403);
  });

  it('moves upcoming reminders when the reminder times change', async () => {
    const { id } = await schedule();
    await worker.drain();
    expect(worker.reminders.forMeeting(id).map((job) => job.offsetMinutes)).toEqual([60]);

    await as(admin).patch('/admin/settings', { reminderOffsetsMinutes: [30] });
    await worker.drain();
    expect(worker.reminders.forMeeting(id).map((j) => j.offsetMinutes)).toContain(30);

    // The old 60-minute job, if it still fires, is ignored: 60 is no longer a reminder time.
    setLondonTime('17:00');
    const old = worker.reminders.forMeeting(id).find((job) => job.offsetMinutes === 60);
    if (old) expect(await worker.fire(old)).toBe(0);
    setLondonTime('17:30');
    await worker.fireDueReminders();
    expect(
      worker.push.to(STUDENT_TOKEN).filter((m) => m.data['type'] === 'meeting.reminder'),
    ).toHaveLength(1);

    // The sweep's safety net adds nothing back: both reminder times have passed.
    await ensureUpcomingReminders(worker.deps);
    expect(worker.reminders.forMeeting(id)).toHaveLength(0);
  });
});

describe('cleanup', () => {
  it('removes expired codes, old sessions, old outbox rows and dead tokens only', async () => {
    const old = new Date(api.clock.now().getTime() - 200 * 24 * 3600 * 1000);
    await db.outboxEvent.create({
      data: {
        type: 'x',
        aggregateType: 'x',
        aggregateId: 'x',
        payload: {},
        status: 'DISPATCHED',
        dispatchedAt: old,
      },
    });
    await db.pushToken.updateMany({
      where: { token: OTHER_TOKEN },
      data: { invalidatedAt: old },
    });
    await db.session.updateMany({
      where: { userId: otherStudent.userId },
      data: { revokedAt: old, revocationReason: 'LOGOUT' },
    });
    const result = await runCleanup({
      db,
      logger: silentLogger,
      now: api.clock.now,
      storage: new FakeObjectStorage(),
    });
    expect(result).toMatchObject({ outboxEvents: 1, pushTokens: 1, sessions: 1 });
    expect(await db.pushToken.count()).toBe(2);
    expect(await db.session.count({ where: { userId: student.userId } })).toBe(1);
    const again = await runCleanup({
      db,
      logger: silentLogger,
      now: api.clock.now,
      storage: new FakeObjectStorage(),
    });
    expect(again).toMatchObject({ outboxEvents: 0, pushTokens: 0, sessions: 0 });
  });
});
