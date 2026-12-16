import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { reconcileAttendance } from '../../src/modules/attendance/attendance-reconciliation.js';
import { bearer, buildApi, signIn, type SignedIn, type TestApi } from '../helpers/api.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';

/**
 * Reading attendance and admin corrections (plan.md Phase 11) against PostgreSQL. The intervals
 * are written directly; how webhooks make them is covered by attendance.test.ts.
 *
 * One 60-minute class. Minutes below are from its start.
 */

let db: Database;
let api: TestApi;
let admin: SignedIn;
let instructor: SignedIn;
let otherInstructor: SignedIn;
let amelia: SignedIn;
let oliver: SignedIn;
let groupId: string;
let id: string;
let start: number;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

const as = (who: SignedIn) => ({
  get: (path: string) =>
    request(api.app)
      .get(`/api/v1${path}`)
      .set(...bearer(who.accessToken)),
  post: (path: string, body: object = {}) =>
    request(api.app)
      .post(`/api/v1${path}`)
      .set(...bearer(who.accessToken))
      .send(body),
  patch: (path: string, body: object) =>
    request(api.app)
      .patch(`/api/v1${path}`)
      .set(...bearer(who.accessToken))
      .send(body),
});

async function person(role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN', name: string) {
  const user = await createUser(db, { roles: [role], name });
  return signIn(api, user.phoneE164);
}

const at = (minutes: number) => new Date(start + minutes * 60_000);
const iso = (minutes: number) => at(minutes).toISOString();

async function interval(
  who: SignedIn,
  from: number,
  to: number | null,
  needsReview = false,
): Promise<string> {
  const row = await db.attendanceSession.create({
    data: {
      meetingId: id,
      userId: who.userId,
      joinedAt: at(from),
      leftAt: to === null ? null : at(to),
      source: 'WEBHOOK',
      needsReview,
    },
    select: { id: true },
  });
  return row.id;
}

async function startClass(inGroup = groupId): Promise<string> {
  const res = await as(admin).post('/meetings', {
    groupId: inGroup,
    title: 'Road signs',
    type: 'INSTANT',
  });
  start = api.clock.now().getTime();
  return res.body.data.meeting.id as string;
}

/** Ends the class at 60 minutes and runs the clean-up job that finalises it. */
async function endClass(): Promise<void> {
  api.clock.advance(at(60).getTime() - api.clock.now().getTime());
  expect((await as(instructor).post(`/meetings/${id}/end`)).status).toBe(200);
  api.clock.advance(3 * 60_000);
  await reconcileAttendance({ db, logger: silentLogger, now: api.clock.now });
}

const setMinimum = (percent: number | null) =>
  as(admin).patch('/admin/settings', { attendanceThresholdPercent: percent });

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db, { env: { ACCESS_TOKEN_TTL_SECONDS: 24 * 3600 } });
  admin = await person('ADMIN', 'Alex Morgan');
  instructor = await person('INSTRUCTOR', 'Priya Shah');
  otherInstructor = await person('INSTRUCTOR', 'Daniel Hughes');
  amelia = await person('STUDENT', 'Amelia Clarke');
  oliver = await person('STUDENT', 'Oliver Bennett');
  groupId = (await as(admin).post('/groups', { name: 'Evenings' })).body.data.id as string;
  await as(admin).post(`/groups/${groupId}/instructors`, { instructorId: instructor.userId });
  for (const who of [amelia, oliver]) {
    await as(admin).post(`/groups/${groupId}/enrollments`, { studentId: who.userId });
  }
  id = await startClass();
});

describe('a class’s attendance', () => {
  it('shows the figures so far while the class is live', async () => {
    await interval(amelia, 0, 10);
    await interval(amelia, 12, null);
    api.clock.advance(20 * 60_000);
    const res = await as(instructor).get(`/meetings/${id}/attendance`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({
      state: 'LIVE',
      meetingSeconds: 1200,
      totals: { students: 2, present: 0, absent: 0, pending: 2, needsReview: 0 },
    });
    expect(res.body.data.students).toMatchObject([
      {
        user: { name: 'Amelia Clarke' },
        result: 'PENDING',
        percentage: 90,
        attendedSeconds: 1080,
        inClassNow: true,
        firstJoinedAt: iso(0),
        lastLeftAt: null,
        connections: 2,
      },
      { user: { name: 'Oliver Bennett' }, percentage: 0, inClassNow: false, connections: 0 },
    ]);
  });

  it('shows the final results, with the minimum they were judged against', async () => {
    await setMinimum(75);
    await interval(amelia, 0, 45);
    await interval(oliver, 0, 44);
    await endClass();
    await setMinimum(50);
    const res = await as(instructor).get(`/meetings/${id}/attendance`);
    expect(res.body.data).toMatchObject({
      state: 'READY',
      thresholdPercent: 75,
      meetingSeconds: 3600,
      totals: { students: 2, present: 1, absent: 1, pending: 0, needsReview: 0 },
      students: [
        { user: { name: 'Amelia Clarke' }, result: 'PRESENT', percentage: 75, lastLeftAt: iso(45) },
        { user: { name: 'Oliver Bennett' }, result: 'ABSENT', percentage: 73.33 },
      ],
    });
  });

  it('says it is still being worked out just after the class ends', async () => {
    await interval(amelia, 0, null);
    api.clock.advance(60 * 60_000);
    await as(instructor).post(`/meetings/${id}/end`);
    const res = await as(instructor).get(`/meetings/${id}/attendance`);
    expect(res.body.data.state).toBe('CALCULATING');
    expect(res.body.data.students[0]).toMatchObject({ result: 'PENDING', inClassNow: false });
  });

  it('is only for the people who run the class', async () => {
    for (const path of [
      `/meetings/${id}/attendance`,
      `/meetings/${id}/attendance/${amelia.userId}`,
    ]) {
      expect((await as(amelia).get(path)).status).toBe(403);
      expect((await as(otherInstructor).get(path)).status).toBe(404);
      expect((await as(instructor).get(path)).status).toBe(200);
      expect((await as(admin).get(path)).status).toBe(200);
    }
  });

  it('lists classes with totals, within scope, and finds those needing a check', async () => {
    await setMinimum(50);
    await interval(amelia, 0, 60);
    await interval(oliver, 5, 5, true);
    await endClass();
    const other = (await as(admin).post('/groups', { name: 'Weekends' })).body.data.id as string;
    await startClass(other);

    const all = await as(admin).get('/attendance/meetings');
    expect(all.body.meta.total).toBe(2);
    expect(all.body.data).toMatchObject([{ state: 'LIVE' }, { state: 'READY' }]);

    const mine = await as(instructor).get('/attendance/meetings');
    expect(mine.body.data).toMatchObject([
      {
        meeting: { id, group: { name: 'Evenings' } },
        totals: { students: 2, present: 1, absent: 0, pending: 1, needsReview: 1 },
      },
    ]);
    expect((await as(otherInstructor).get('/attendance/meetings')).body.meta.total).toBe(0);
    expect((await as(amelia).get('/attendance/meetings')).status).toBe(403);

    const toCheck = await as(admin).get('/attendance/meetings?needsReview=true');
    expect(toCheck.body.data).toMatchObject([{ meeting: { id } }]);
    const fine = await as(admin).get('/attendance/meetings?needsReview=false');
    expect(fine.body.meta.total).toBe(1);
  });
});

describe('a student’s history', () => {
  it('gives students their own results and no one else’s', async () => {
    await setMinimum(80);
    await interval(amelia, 0, 60);
    await endClass();
    const mine = await as(amelia).get('/users/me/attendance');
    expect(mine.status).toBe(200);
    expect(mine.body.data).toMatchObject({
      student: { name: 'Amelia Clarke' },
      totals: { classes: 1, present: 1, absent: 0, pending: 0 },
      records: [{ meeting: { id }, result: 'PRESENT', percentage: 100, thresholdPercent: 80 }],
    });
    expect(mine.body.meta).toMatchObject({ page: 1, total: 1, totalPages: 1 });
    expect((await as(oliver).get('/users/me/attendance')).body.data.totals.absent).toBe(1);
    expect((await as(oliver).get(`/attendance/students/${amelia.userId}`)).status).toBe(403);
  });

  it('gives an instructor only the classes of the groups they teach', async () => {
    await interval(amelia, 0, 60);
    await endClass();
    // Amelia's other class, in a group this instructor doesn't teach.
    const other = (await as(admin).post('/groups', { name: 'Weekends' })).body.data.id as string;
    await as(admin).post(`/groups/${other}/enrollments`, { studentId: amelia.userId });
    const first = id;
    id = await startClass(other);
    api.clock.advance(30 * 60_000);
    await as(admin).post(`/meetings/${id}/end`);
    api.clock.advance(3 * 60_000);
    await reconcileAttendance({ db, logger: silentLogger, now: api.clock.now });

    const path = `/attendance/students/${amelia.userId}`;
    const forAdmin = await as(admin).get(path);
    expect(forAdmin.body.data.totals.classes).toBe(2);
    const forInstructor = await as(instructor).get(path);
    expect(forInstructor.body.data.totals.classes).toBe(1);
    expect(forInstructor.body.data.records[0].meeting.id).toBe(first);
    expect((await as(otherInstructor).get(path)).status).toBe(404);
  });
});

describe('corrections', () => {
  it('lets an admin fix an uncertain time, works the result out again and logs both sides', async () => {
    await setMinimum(50);
    const record = await interval(amelia, 10, 10, true);
    await endClass();
    const before = await as(admin).get(`/meetings/${id}/attendance/${amelia.userId}`);
    expect(before.body.data).toMatchObject({
      student: { result: 'PENDING', needsReview: true },
      intervals: [{ id: record, needsReview: true, correction: null }],
      canCorrect: true,
    });

    const res = await as(admin).post(`/admin/attendance/${record}/correction`, {
      joinedAt: iso(10),
      leftAt: iso(55),
      reason: 'Instructor confirmed they stayed',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({
      student: { result: 'PRESENT', percentage: 75, needsReview: false },
      intervals: [
        {
          leftAt: iso(55),
          correction: {
            reason: 'Instructor confirmed they stayed',
            by: { name: 'Alex Morgan' },
          },
        },
      ],
    });

    const log = await db.auditLog.findFirstOrThrow({ where: { action: 'attendance.corrected' } });
    expect(log).toMatchObject({
      actorId: admin.userId,
      targetType: 'attendance_session',
      targetId: record,
      before: { leftAt: iso(10), needsReview: true, result: 'PENDING', percentage: 0 },
      after: { leftAt: iso(55), needsReview: false, result: 'PRESENT', percentage: 75 },
      metadata: { userId: amelia.userId, reason: 'Instructor confirmed they stayed' },
    });
  });

  it('can stop counting a time, and add one that wasn’t recorded', async () => {
    await setMinimum(50);
    const wrong = await interval(amelia, 0, 60);
    await endClass();
    const none = await as(admin).post(`/admin/attendance/${wrong}/correction`, {
      joinedAt: iso(0),
      leftAt: iso(0),
      reason: 'Someone else used the phone',
    });
    expect(none.body.data.student).toMatchObject({ result: 'ABSENT', percentage: 0 });

    const added = await as(admin).post('/admin/attendance', {
      meetingId: id,
      userId: oliver.userId,
      // A whole minute before the start, as a time picker gives it: cut to the start.
      joinedAt: iso(-0.5),
      leftAt: iso(30),
      reason: 'Sat next to a classmate',
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(added.body.data).toMatchObject({
      student: { result: 'PRESENT', percentage: 50 },
      intervals: [{ joinedAt: iso(0), leftAt: iso(30) }],
    });
  });

  it('refuses times that overlap, miss the class or run backwards, and a missing reason', async () => {
    await interval(amelia, 0, 30);
    await endClass();
    const add = (body: object) =>
      as(admin).post('/admin/attendance', {
        meetingId: id,
        userId: amelia.userId,
        reason: 'Because',
        ...body,
      });
    expect((await add({ joinedAt: iso(20), leftAt: iso(40) })).status).toBe(409);
    expect((await add({ joinedAt: iso(70), leftAt: iso(80) })).status).toBe(400);
    expect((await add({ joinedAt: iso(40), leftAt: iso(35) })).status).toBe(400);
    expect((await add({ joinedAt: iso(40), leftAt: iso(45), reason: ' ' })).status).toBe(400);
    expect((await add({ joinedAt: iso(30), leftAt: iso(45) })).status).toBe(201);
  });

  it('is for admins only, after the class, and for people on its attendance', async () => {
    const record = await interval(amelia, 0, 30);
    const body = { joinedAt: iso(0), leftAt: iso(40), reason: 'Checked' };
    const path = `/admin/attendance/${record}/correction`;
    const early = await as(admin).post(path, body);
    expect(early.status).toBe(422);
    await endClass();
    for (const who of [instructor, amelia]) {
      expect((await as(who).post(path, body)).status).toBe(403);
      const add = { meetingId: id, userId: amelia.userId, ...body };
      expect((await as(who).post('/admin/attendance', add)).status).toBe(403);
    }
    const stranger = await as(admin).post('/admin/attendance', {
      meetingId: id,
      userId: otherInstructor.userId,
      ...body,
    });
    expect(stranger.status).toBe(422);
    const forInstructor = await as(instructor).get(`/meetings/${id}/attendance/${amelia.userId}`);
    expect(forInstructor.body.data.canCorrect).toBe(false);
    expect((await db.attendanceSession.findUniqueOrThrow({ where: { id: record } })).source).toBe(
      'WEBHOOK',
    );
  });
});
