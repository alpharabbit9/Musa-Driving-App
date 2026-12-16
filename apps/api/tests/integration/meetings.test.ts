import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { createLogger } from '../../src/infrastructure/logger/logger.js';
import { endOverdueMeetings } from '../../src/modules/meetings/meeting-lifecycle.js';
import { bearer, buildApi, signIn, type SignedIn, type TestApi } from '../helpers/api.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';

/**
 * plan.md Phase 6: meetings, scheduling, join codes and join eligibility, through the real API
 * and PostgreSQL. The test clock starts at 2026-12-08T10:00Z (10:00 in London, GMT).
 */

let db: Database;
let api: TestApi;
let logLines: string[];
let admin: SignedIn;
let instructor: SignedIn;
let otherInstructor: SignedIn;
let student: SignedIn;
let outsider: SignedIn;
let groupId: string;
let otherGroupId: string;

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

beforeEach(async () => {
  await resetDatabase(db);
  logLines = [];
  const logger = createLogger(
    { LOG_LEVEL: 'trace', LOG_PRETTY: false, SERVICE_NAME: 'test', NODE_ENV: 'test' },
    { destination: { write: (line: string) => logLines.push(line) } },
  );
  // Tests move the clock by hours; keep access tokens valid for the whole day.
  api = buildApi(db, { logger, env: { ACCESS_TOKEN_TTL_SECONDS: 24 * 3600 } });
  admin = await person(['ADMIN'], 'Alex Morgan');
  instructor = await person(['INSTRUCTOR'], 'Priya Shah');
  otherInstructor = await person(['INSTRUCTOR'], 'Tom Reid');
  student = await person(['STUDENT'], 'Amelia Clarke');
  outsider = await person(['STUDENT'], 'Noah Patel');

  groupId = (await as(admin).post('/groups', { name: 'Evenings' })).body.data.id;
  otherGroupId = (await as(admin).post('/groups', { name: 'Weekends' })).body.data.id;
  await as(admin).post(`/groups/${groupId}/instructors`, { instructorId: instructor.userId });
  await as(admin).post(`/groups/${otherGroupId}/instructors`, {
    instructorId: otherInstructor.userId,
  });
  await as(admin).post(`/groups/${groupId}/enrollments`, { studentId: student.userId });
  await as(admin).post(`/groups/${otherGroupId}/enrollments`, { studentId: outsider.userId });
});

type Method = 'get' | 'post' | 'patch';

function call(who: SignedIn, method: Method, path: string, body?: object) {
  const req = request(api.app)
    [method](`/api/v1${path}`)
    .set(...bearer(who.accessToken));
  return body ? req.send(body) : req;
}

const as = (who: SignedIn) => ({
  get: (path: string) => call(who, 'get', path),
  post: (path: string, body?: object) => call(who, 'post', path, body),
  patch: (path: string, body: object) => call(who, 'patch', path, body),
});

/** Moves the test clock to a London wall-clock time on 8 December 2026 (GMT, so = UTC). */
function setLondonTime(hhmm: string): void {
  const target = new Date(`2026-12-08T${hhmm}:00.000Z`).getTime();
  api.clock.advance(target - api.clock.now().getTime());
}

async function schedule(
  who: SignedIn = instructor,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; code: string; body: Record<string, unknown> }> {
  const res = await as(who).post('/meetings', {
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
    body: res.body.data as Record<string, unknown>,
  };
}

const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((item) => item.id);

const join = (who: SignedIn, meetingId: string, code?: string) =>
  as(who).post(`/meetings/${meetingId}/join`, code === undefined ? {} : { code });

describe('scheduling', () => {
  it('lets an instructor schedule a class that students of the group see at the right UK time', async () => {
    const { id, code, body } = await schedule();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    const meeting = body['meeting'] as Record<string, unknown>;
    expect(meeting).toMatchObject({
      status: 'SCHEDULED',
      startsAt: '2026-12-08T18:00:00.000Z',
      endsAt: '2026-12-08T19:30:00.000Z',
      startsAtLocal: '2026-12-08T18:00',
      timeZone: 'Europe/London',
      durationMinutes: 90,
      host: { id: instructor.userId, name: 'Priya Shah' },
      viewer: { canManage: true, canRotateJoinCode: true, canRevokeJoinCode: false },
      joinCode: { active: true },
      features: { videoEnabled: false },
    });

    const list = await as(student).get('/meetings');
    expect(list.status).toBe(200);
    expect(ids(list)).toEqual([id]);
    expect(list.body.data[0].startsAtLocal).toBe('2026-12-08T18:00');

    const detail = await as(student).get(`/meetings/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.joinCode).toBeNull();
    expect(detail.body.data.viewer).toMatchObject({ canManage: false, joinsAsHost: false });

    // Audit and outbox, with no code anywhere.
    const audit = await db.auditLog.findMany({ where: { targetId: id } });
    expect(audit.map((row) => row.action)).toEqual(['meeting.created']);
    const events = await db.outboxEvent.findMany({ where: { aggregateId: id } });
    expect(events.map((event) => event.type)).toEqual(['meeting.created']);
  });

  it('keeps a class at 18:00 London time after the March clock change', async () => {
    const res = await as(instructor).post('/meetings', {
      groupId,
      title: 'After the clocks change',
      type: 'SCHEDULED',
      startsAtLocal: '2027-03-29T18:00',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.meeting.startsAt).toBe('2027-03-29T17:00:00.000Z');
    expect(res.body.data.meeting.startsAtLocal).toBe('2027-03-29T18:00');

    // Moved to the Friday before the change (GMT): the UTC time moves, the clock time doesn't.
    const moved = await as(instructor).patch(`/meetings/${res.body.data.meeting.id}`, {
      startsAtLocal: '2027-03-26T18:00',
    });
    expect(moved.status).toBe(200);
    expect(moved.body.data.startsAt).toBe('2027-03-26T18:00:00.000Z');
    expect(moved.body.data.startsAtLocal).toBe('2027-03-26T18:00');
  });

  it('refuses a start time that does not exist in the UK, or is in the past', async () => {
    const gap = await as(instructor).post('/meetings', {
      groupId,
      title: 'In the gap',
      type: 'SCHEDULED',
      startsAtLocal: '2027-03-28T01:30',
    });
    expect(gap.status).toBe(400);
    expect(gap.body.error.details[0]).toMatchObject({ path: 'startsAtLocal' });

    const past = await as(instructor).post('/meetings', {
      groupId,
      title: 'Too late',
      type: 'SCHEDULED',
      startsAtLocal: '2026-12-08T09:00',
    });
    expect(past.status).toBe(400);
  });

  it('creates an instant class live, and schedules its safety end', async () => {
    const res = await as(instructor).post('/meetings', {
      groupId,
      title: 'Quick revision',
      type: 'INSTANT',
      durationMinutes: 30,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.meeting).toMatchObject({ status: 'LIVE', type: 'INSTANT' });
    expect(res.body.data.meeting.startedAt).not.toBeNull();
    const id = res.body.data.meeting.id as string;
    const endsAt = new Date(res.body.data.meeting.endsAt as string).getTime();
    expect(api.autoEnds).toEqual([{ meetingId: id, runAt: new Date(endsAt + 30 * 60_000) }]);
  });

  it('keeps instructors to their own groups and students out of changes', async () => {
    const theirs = await as(otherInstructor).post('/meetings', {
      groupId,
      title: 'Not my group',
      type: 'SCHEDULED',
      startsAtLocal: '2026-12-09T18:00',
    });
    expect(theirs.status).toBe(404);

    const { id } = await schedule();
    expect((await as(otherInstructor).get(`/meetings/${id}`)).status).toBe(404);
    expect((await as(otherInstructor).patch(`/meetings/${id}`, { title: 'Mine now' })).status).toBe(
      404,
    );
    expect((await as(otherInstructor).post(`/meetings/${id}/cancel`)).status).toBe(404);
    expect((await as(otherInstructor).post(`/meetings/${id}/join-codes`)).status).toBe(404);

    expect(
      (await as(student).post('/meetings', { groupId, title: 'x', type: 'INSTANT' })).status,
    ).toBe(403);
    expect((await as(student).patch(`/meetings/${id}`, { title: 'Mine now' })).status).toBe(403);
    expect((await as(student).post(`/meetings/${id}/start`)).status).toBe(403);

    // A student of another group can't see it.
    expect((await as(outsider).get(`/meetings/${id}`)).status).toBe(404);
    expect((await as(outsider).get('/meetings')).body.data).toEqual([]);

    // Admins manage any meeting, and can choose the host.
    const byAdmin = await schedule(admin, { hostId: instructor.userId });
    expect((byAdmin.body['meeting'] as { host: { id: string } }).host.id).toBe(instructor.userId);
    const badHost = await as(admin).post('/meetings', {
      groupId,
      title: 'Wrong host',
      type: 'INSTANT',
      hostId: otherInstructor.userId,
    });
    expect(badHost.status).toBe(422);
  });

  it('removing an instructor from the group removes their control of its classes', async () => {
    const { id } = await schedule();
    await as(admin).post(`/groups/${groupId}/instructors/${instructor.userId}/remove`);
    expect((await as(instructor).get(`/meetings/${id}`)).status).toBe(404);
    expect((await as(instructor).post(`/meetings/${id}/cancel`)).status).toBe(404);
  });

  it('follows the state machine and rejects every other transition with 422', async () => {
    const { id } = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30' });
    const post = (action: string) => as(instructor).post(`/meetings/${id}/${action}`);

    expect((await post('end')).status).toBe(422);
    const started = await post('start');
    expect(started.status).toBe(200);
    expect(started.body.data.status).toBe('LIVE');
    expect(api.autoEnds.map((job) => job.meetingId)).toContain(id);

    const again = await post('start');
    expect(again.status).toBe(422);
    expect(again.body.error).toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
      details: { from: 'LIVE', to: 'LIVE' },
    });
    expect((await post('cancel')).status).toBe(422);
    expect(
      (await as(instructor).patch(`/meetings/${id}`, { startsAtLocal: '2026-12-09T10:00' })).status,
    ).toBe(422);
    expect((await as(instructor).patch(`/meetings/${id}`, { durationMinutes: 120 })).status).toBe(
      200,
    );

    expect((await post('end')).status).toBe(200);
    for (const action of ['start', 'end', 'cancel']) {
      expect((await post(action)).status).toBe(422);
    }
    expect((await as(instructor).patch(`/meetings/${id}`, { title: 'Later' })).status).toBe(422);

    const second = await schedule();
    const cancelled = await as(instructor).post(`/meetings/${second.id}/cancel`, {
      reason: 'Instructor unwell',
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({
      status: 'CANCELLED',
      cancellationReason: 'Instructor unwell',
    });
    for (const action of ['start', 'end', 'cancel']) {
      expect((await as(instructor).post(`/meetings/${second.id}/${action}`)).status).toBe(422);
    }

    const actions = (
      await db.auditLog.findMany({ where: { targetId: id }, orderBy: { createdAt: 'asc' } })
    ).map((row) => row.action);
    expect(actions).toEqual([
      'meeting.created',
      'meeting.started',
      'meeting.updated',
      'meeting.ended',
    ]);
    const types = (await db.outboxEvent.findMany({ where: { aggregateId: second.id } })).map(
      (event) => event.type,
    );
    expect(types.sort()).toEqual(['meeting.cancelled', 'meeting.created']);
  });

  it('cannot start a class more than an hour early', async () => {
    const { id } = await schedule();
    const res = await as(instructor).post(`/meetings/${id}/start`);
    expect(res.status).toBe(422);
    setLondonTime('17:05');
    expect((await as(instructor).post(`/meetings/${id}/start`)).status).toBe(200);
  });

  it('lists upcoming and past classes', async () => {
    const soon = await schedule(instructor, { startsAtLocal: '2026-12-08T11:00' });
    const later = await schedule();
    await as(instructor).post(`/meetings/${soon.id}/cancel`);
    const upcoming = await as(student).get('/meetings?when=upcoming');
    expect(ids(upcoming)).toEqual([later.id]);
    const past = await as(student).get('/meetings?when=past');
    expect(ids(past)).toEqual([soon.id]);
  });

  it('keeps a live class that runs late open until it ends', async () => {
    const { id, code } = await schedule(instructor, {
      startsAtLocal: '2026-12-08T10:30',
      durationMinutes: 30,
    });
    setLondonTime('10:30');
    await as(instructor).post(`/meetings/${id}/start`);

    // 15 minutes over: people who dropped out can come back, and it's still a current class.
    setLondonTime('11:15');
    expect((await join(student, id, code)).body.data).toMatchObject({ eligible: true });
    expect((await join(instructor, id)).body.data).toMatchObject({ eligible: true, role: 'HOST' });
    expect(ids(await as(student).get('/meetings?when=upcoming'))).toEqual([id]);
    expect(ids(await as(student).get('/meetings?when=past'))).toEqual([]);

    // Past the limit it counts as over, even before the worker gets to it.
    setLondonTime('11:30');
    expect((await join(student, id, code)).body.data.reason).toBe('MEETING_ENDED');
    expect(ids(await as(student).get('/meetings?when=upcoming'))).toEqual([]);
    expect(ids(await as(student).get('/meetings?when=past'))).toEqual([id]);
  });

  it('closes a scheduled class that was never started at its end time', async () => {
    const { id, code } = await schedule(instructor, {
      startsAtLocal: '2026-12-08T10:30',
      durationMinutes: 30,
    });
    setLondonTime('11:00');
    expect((await join(student, id, code)).body.data.reason).toBe('MEETING_ENDED');
    expect(ids(await as(student).get('/meetings?when=past'))).toEqual([id]);
  });

  it('ends classes left live past their end time plus grace', async () => {
    const { id } = await schedule(instructor, {
      startsAtLocal: '2026-12-08T10:30',
      durationMinutes: 30,
    });
    setLondonTime('10:20');
    await as(instructor).post(`/meetings/${id}/start`);
    const deps = { db, logger: silentLogger, now: api.clock.now, graceMinutes: 30 };

    setLondonTime('11:20');
    expect(await endOverdueMeetings(deps, id)).toBe(0);
    setLondonTime('11:31');
    expect(await endOverdueMeetings(deps)).toBe(1);
    expect(await endOverdueMeetings(deps)).toBe(0);
    const row = await db.meeting.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('ENDED');
    const audit = await db.auditLog.findFirst({ where: { targetId: id, action: 'meeting.ended' } });
    expect(audit?.actorId).toBeNull();
  });
});

describe('join codes and eligibility', () => {
  it('accepts an eligible student’s code and explains every refusal', async () => {
    const { id, code } = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30' });

    // Too early: the code is right but the class isn't open yet.
    const early = await join(student, id, code);
    expect(early.status).toBe(200);
    expect(early.body.data).toMatchObject({ eligible: false, reason: 'NOT_OPEN_YET' });
    expect(early.body.data.opensAt).toBe('2026-12-08T10:15:00.000Z');

    setLondonTime('10:20');
    const ok = await join(student, id, code.toLowerCase().replace('-', ''));
    expect(ok.body.data).toMatchObject({
      eligible: true,
      reason: null,
      role: 'STUDENT',
      capabilities: { mic: true, camera: false, screenShare: false },
    });

    expect((await join(student, id)).body.data.reason).toBe('CODE_REQUIRED');
    expect((await join(student, id, 'ABCD-EFGH')).body.data.reason).toBe('CODE_INVALID');
    expect((await join(student, id, 'not a code')).body.data.reason).toBe('CODE_INVALID');

    // A valid code, but not in the group.
    expect((await join(outsider, id, code)).body.data.reason).toBe('NOT_ENROLLED');
    expect((await join(otherInstructor, id, code)).body.data.reason).toBe('NOT_ENROLLED');

    // Hosts need no code.
    expect((await join(instructor, id)).body.data).toMatchObject({ eligible: true, role: 'HOST' });
    expect((await join(admin, id)).body.data).toMatchObject({ eligible: true, role: 'HOST' });
  });

  it('rejects a code for another class', async () => {
    const first = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30' });
    const second = await schedule(instructor, { startsAtLocal: '2026-12-08T10:40' });
    setLondonTime('10:25');
    expect((await join(student, first.id, second.code)).body.data.reason).toBe('CODE_INVALID');
    expect((await join(student, first.id, first.code)).body.data.eligible).toBe(true);
  });

  it('rotating replaces the code at once; revoking (admin only) stops every code', async () => {
    const { id, code } = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30' });
    setLondonTime('10:20');

    const rotated = await as(instructor).post(`/meetings/${id}/join-codes`);
    expect(rotated.status).toBe(201);
    const newCode = rotated.body.data.code as string;
    expect(newCode).not.toBe(code);
    expect((await join(student, id, code)).body.data.reason).toBe('CODE_INVALID');
    expect((await join(student, id, newCode)).body.data.eligible).toBe(true);

    expect((await as(instructor).post(`/meetings/${id}/join-codes/revoke`)).status).toBe(403);
    const revoked = await as(admin).post(`/meetings/${id}/join-codes/revoke`);
    expect(revoked.body.data).toMatchObject({ changed: true, joinCode: { active: false } });
    expect((await as(admin).post(`/meetings/${id}/join-codes/revoke`)).body.data.changed).toBe(
      false,
    );
    expect((await join(student, id, newCode)).body.data.reason).toBe('CODE_INVALID');

    const fresh = await as(admin).post(`/meetings/${id}/join-codes`);
    expect((await join(student, id, fresh.body.data.code as string)).body.data.eligible).toBe(true);

    const codes = await db.meetingAccessCode.findMany({ where: { meetingId: id } });
    expect(codes.filter((row) => row.revokedAt === null)).toHaveLength(1);
    expect(codes.map((row) => row.revocationReason).sort()).toEqual(
      ['REVOKED', 'ROTATED', null].sort(),
    );
  });

  it('refuses cancelled, ended, locked, banned and full classes', async () => {
    const cancelled = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30' });
    await as(instructor).post(`/meetings/${cancelled.id}/cancel`);
    expect((await join(student, cancelled.id, cancelled.code)).body.data.reason).toBe(
      'MEETING_CANCELLED',
    );

    const ended = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30' });
    setLondonTime('10:20');
    await as(instructor).post(`/meetings/${ended.id}/start`);
    await as(instructor).post(`/meetings/${ended.id}/end`);
    expect((await join(student, ended.id, ended.code)).body.data.reason).toBe('MEETING_ENDED');

    const live = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30', capacity: 1 });
    await db.meeting.update({ where: { id: live.id }, data: { lockedAt: api.clock.now() } });
    expect((await join(student, live.id, live.code)).body.data.reason).toBe('MEETING_LOCKED');
    await db.meeting.update({ where: { id: live.id }, data: { lockedAt: null } });

    await db.meetingRestriction.create({
      data: {
        meetingId: live.id,
        userId: student.userId,
        type: 'BANNED',
        createdById: instructor.userId,
      },
    });
    expect((await join(student, live.id, live.code)).body.data.reason).toBe('BANNED');
    await db.meetingRestriction.updateMany({
      where: { meetingId: live.id },
      data: { liftedAt: api.clock.now(), liftedById: instructor.userId },
    });

    // Capacity 1, and another student is in the room.
    await db.attendanceSession.create({
      data: {
        meetingId: live.id,
        userId: outsider.userId,
        joinedAt: api.clock.now(),
        source: 'WEBHOOK',
      },
    });
    expect((await join(student, live.id, live.code)).body.data.reason).toBe('MEETING_FULL');
    await db.attendanceSession.updateMany({
      where: { meetingId: live.id },
      data: { leftAt: api.clock.now() },
    });
    expect((await join(student, live.id, live.code)).body.data.eligible).toBe(true);
  });

  it('refuses suspended, pending, unenrolled and signed-out callers', async () => {
    const { id, code } = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30' });
    setLondonTime('10:20');

    // Removing the enrolment ends access at once.
    await as(admin).post(`/groups/${groupId}/enrollments/${student.userId}/remove`);
    expect((await join(student, id, code)).body.data.reason).toBe('NOT_ENROLLED');
    await as(admin).post(`/groups/${groupId}/enrollments`, { studentId: student.userId });
    expect((await join(student, id, code)).body.data.eligible).toBe(true);

    // A revoked session.
    await as(admin).post(`/admin/sessions/${student.sessionId}/revoke`);
    const revoked = await join(student, id, code);
    expect(revoked.status).toBe(401);
    expect(revoked.body.error.code).toBe('SESSION_REVOKED');

    // A suspended account (status checked on every request).
    await db.user.update({ where: { id: outsider.userId }, data: { status: 'SUSPENDED' } });
    const suspended = await join(outsider, id, code);
    expect(suspended.status).toBe(403);
    expect(suspended.body.error.code).toBe('ACCOUNT_SUSPENDED');

    // A pending applicant with a valid code.
    const pending = await createUser(db, { status: 'PENDING_APPROVAL', name: 'New Person' });
    api.clock.advance(61_000);
    const pendingSession = await signInPending(pending.phoneE164);
    const res = await request(api.app)
      .post(`/api/v1/meetings/${id}/join`)
      .set(...bearer(pendingSession))
      .send({ code });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_PENDING_APPROVAL');
  });

  it('records repeated wrong codes as a security event', async () => {
    const { id } = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30' });
    for (let i = 0; i < 6; i++) {
      expect((await join(student, id, 'ABCD-EFGH')).body.data.reason).toBe('CODE_INVALID');
    }
    const events = await db.securityEvent.findMany({
      where: { type: 'join_code.repeated_failures' },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ userId: student.userId, severity: 'WARNING' });
  });

  it('never shows the code again, and never logs or stores it in plain text', async () => {
    const { id, code } = await schedule(instructor, { startsAtLocal: '2026-12-08T10:30' });
    setLondonTime('10:20');
    const rotated = (await as(instructor).post(`/meetings/${id}/join-codes`)).body.data
      .code as string;
    await join(student, id, rotated);
    await join(student, id, code);

    const compact = (value: string) => value.replace('-', '');
    const secrets = [code, compact(code), rotated, compact(rotated)];

    const reads = [
      await as(instructor).get(`/meetings/${id}`),
      await as(admin).get(`/meetings/${id}`),
      await as(student).get(`/meetings/${id}`),
      await as(instructor).get('/meetings'),
    ];
    for (const res of reads) {
      for (const secret of secrets) expect(JSON.stringify(res.body)).not.toContain(secret);
    }

    const logs = logLines.join('\n');
    expect(logs.length).toBeGreaterThan(0);
    for (const secret of secrets) expect(logs).not.toContain(secret);

    const stored = JSON.stringify([
      await db.auditLog.findMany(),
      await db.outboxEvent.findMany(),
      await db.securityEvent.findMany(),
      await db.meetingAccessCode.findMany(),
    ]);
    for (const secret of secrets) expect(stored).not.toContain(secret);
  });
});

/** Signs in an account waiting for approval; returns its (status-only) access token. */
async function signInPending(phone: string): Promise<string> {
  const requested = await request(api.app).post('/api/v1/auth/otp/request').send({ phone });
  const { challengeId, phoneE164 } = requested.body.data as {
    challengeId: string;
    phoneE164: string;
  };
  const message = api.mailbox.latestFor(phoneE164);
  const otp = message ? /\b(\d{6})\b/.exec(message.body)?.[1] : undefined;
  const verified = await request(api.app)
    .post('/api/v1/auth/otp/verify')
    .send({ challengeId, code: otp, device: { platform: 'ANDROID' } });
  return verified.body.data.tokens.accessToken as string;
}
