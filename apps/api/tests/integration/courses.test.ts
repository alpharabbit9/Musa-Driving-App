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
 * plan.md Phase 5: courses, groups, enrolments and instructor assignments, through the real
 * API and PostgreSQL.
 */

let db: Database;
let api: TestApi;
let admin: SignedIn;
let instructor: SignedIn & { userId: string };
let student: SignedIn & { userId: string };

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

async function person(roles: ('STUDENT' | 'INSTRUCTOR' | 'ADMIN')[], name: string) {
  const user = await createUser(db, { roles, name });
  return { ...(await signIn(api, user.phoneE164)), userId: user.id };
}

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db);
  admin = await person(['ADMIN'], 'Alex Morgan');
  instructor = await person(['INSTRUCTOR'], 'Priya Shah');
  student = await person(['STUDENT'], 'Amelia Clarke');
});

type Method = 'get' | 'post' | 'patch';

function call(who: SignedIn | null, method: Method, path: string, body?: object) {
  let req = request(api.app)[method](`/api/v1${path}`);
  if (who) req = req.set(...bearer(who.accessToken));
  return body ? req.send(body) : req;
}

const as = (who: SignedIn) => ({
  get: (path: string) => call(who, 'get', path),
  post: (path: string, body?: object) => call(who, 'post', path, body),
  patch: (path: string, body: object) => call(who, 'patch', path, body),
});

/** An admin-built course with one group; returns their ids. */
async function courseWithGroup(name = 'Weekday evenings') {
  const course = await as(admin).post('/courses', { name: 'Car theory test' });
  expect(course.status).toBe(201);
  const group = await as(admin).post('/groups', { courseId: course.body.data.id, name });
  expect(group.status).toBe(201);
  return { courseId: course.body.data.id as string, groupId: group.body.data.id as string };
}

async function enrol(groupId: string, studentId: string) {
  return as(admin).post(`/groups/${groupId}/enrollments`, { studentId });
}

async function assign(groupId: string, instructorId: string) {
  return as(admin).post(`/groups/${groupId}/instructors`, { instructorId });
}

async function actions(): Promise<string[]> {
  const rows = await db.auditLog.findMany({
    where: { actorId: admin.userId },
    select: { action: true },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((row) => row.action);
}

/** One field of every item in a list. */
const pluck = (items: unknown, key: string): unknown[] =>
  (items as Record<string, unknown>[]).map((item) => item[key]);

const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((item) => item.id);

// ---------------------------------------------------------------------------------------------

describe('exit criterion: an admin builds a course; each role sees the right view', () => {
  it('works end to end', async () => {
    const { courseId, groupId } = await courseWithGroup();
    const other = await as(admin).post('/groups', { courseId, name: 'Saturday mornings' });
    expect((await enrol(groupId, student.userId)).status).toBe(201);
    expect((await assign(groupId, instructor.userId)).status).toBe(201);

    // Admin: everything, with phone numbers in the class list.
    const adminCourse = await as(admin).get(`/courses/${courseId}`);
    expect(pluck(adminCourse.body.data.groups, 'name')).toEqual([
      'Saturday mornings',
      'Weekday evenings',
    ]);
    const adminList = await as(admin).get(`/groups/${groupId}/enrollments`);
    expect(adminList.body.data[0].student.phoneE164).toMatch(/^\+44/);

    // Instructor: only the assigned group, with names but no phone numbers.
    const teaching = await as(instructor).get('/instructor/groups');
    expect(ids(teaching)).toEqual([groupId]);
    expect(teaching.body.data[0]).toMatchObject({
      studentCount: 1,
      instructors: [{ id: instructor.userId, name: 'Priya Shah' }],
      course: { id: courseId, name: 'Car theory test' },
    });
    const classList = await as(instructor).get(`/groups/${groupId}/enrollments`);
    expect(classList.status).toBe(200);
    expect(classList.body.data[0].student).toEqual({
      id: student.userId,
      name: 'Amelia Clarke',
      phoneE164: null,
    });
    const instructorCourse = await as(instructor).get(`/courses/${courseId}`);
    expect(pluck(instructorCourse.body.data.groups, 'id')).toEqual([groupId]);
    expect((await as(instructor).get(`/groups/${groupId}`)).body.data.viewer).toEqual({
      canManage: false,
      canTeach: true,
    });

    // Student: their own group and instructor, but not the class list.
    const mine = await as(student).get('/users/me/groups');
    expect(ids(mine)).toEqual([groupId]);
    expect(mine.body.data[0].instructors[0].name).toBe('Priya Shah');
    expect((await as(student).get(`/groups/${groupId}`)).body.data.viewer).toEqual({
      canManage: false,
      canTeach: false,
    });
    expect((await as(student).get(`/groups/${groupId}/enrollments`)).status).toBe(403);
    expect(ids(await as(student).get('/courses'))).toEqual([courseId]);

    // Neither sees the other group.
    expect((await as(student).get(`/groups/${other.body.data.id}`)).status).toBe(404);
    expect((await as(instructor).get(`/groups/${other.body.data.id}`)).status).toBe(404);

    expect(await actions()).toEqual([
      'course.created',
      'group.created',
      'group.created',
      'enrollment.added',
      'instructor.assigned',
    ]);
  });
});

describe('access control', () => {
  it('only admins change courses, groups, enrolments and assignments', async () => {
    const { courseId, groupId } = await courseWithGroup();
    await assign(groupId, instructor.userId);
    for (const who of [instructor, student]) {
      const responses = await Promise.all([
        as(who).post('/courses', { name: 'New course' }),
        as(who).patch(`/courses/${courseId}`, { name: 'Renamed' }),
        as(who).post(`/courses/${courseId}/archive`),
        as(who).post('/groups', { courseId, name: 'New group' }),
        as(who).patch(`/groups/${groupId}`, { name: 'Renamed' }),
        as(who).post(`/groups/${groupId}/archive`),
        as(who).post(`/groups/${groupId}/enrollments`, { studentId: student.userId }),
        as(who).post(`/groups/${groupId}/enrollments/${student.userId}/remove`),
        as(who).post(`/groups/${groupId}/instructors`, { instructorId: instructor.userId }),
        as(who).post(`/groups/${groupId}/instructors/${instructor.userId}/remove`),
      ]);
      expect(responses.map((res) => res.status)).toEqual(Array(10).fill(403));
    }
    expect((await call(null, 'get', '/courses')).status).toBe(401);
  });

  it('an instructor cannot read groups they are not assigned to', async () => {
    const { groupId } = await courseWithGroup();
    await enrol(groupId, student.userId);
    expect((await as(instructor).get(`/groups/${groupId}`)).status).toBe(404);
    expect((await as(instructor).get(`/groups/${groupId}/enrollments`)).status).toBe(404);
    expect((await as(instructor).get('/groups')).body.data).toEqual([]);
    expect((await as(instructor).get('/courses')).body.data).toEqual([]);
  });

  it('a pending student cannot list courses', async () => {
    await courseWithGroup();
    const pending = await verifyFor(api, nextPhone());
    const res = await call(
      { accessToken: pending.body.data.tokens.accessToken } as SignedIn,
      'get',
      '/courses',
    );
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_PENDING_APPROVAL');
  });

  it('a suspended student cannot list courses', async () => {
    const { groupId } = await courseWithGroup();
    await enrol(groupId, student.userId);
    await request(api.app)
      .post(`/api/v1/admin/users/${student.userId}/suspend`)
      .set(...bearer(admin.accessToken))
      .send({});
    const res = await as(student).get('/courses');
    expect(res.status).toBe(401);
    expect((await as(student).get('/users/me/groups')).status).toBe(401);
  });

  it('only admins filter groups by person; only students have “my groups”', async () => {
    const { groupId } = await courseWithGroup();
    await enrol(groupId, student.userId);
    expect(ids(await as(admin).get(`/groups?studentId=${student.userId}`))).toEqual([groupId]);
    expect((await as(instructor).get(`/groups?studentId=${student.userId}`)).status).toBe(403);
    expect((await as(instructor).get('/users/me/groups')).status).toBe(403);
    expect((await as(student).get('/instructor/groups')).status).toBe(403);
  });
});

describe('enrolments', () => {
  it('no duplicate active enrolment, even for concurrent requests', async () => {
    const { groupId } = await courseWithGroup();
    const results = await Promise.all([1, 2, 3].map(() => enrol(groupId, student.userId)));
    expect(results.map((res) => res.status).sort()).toEqual([200, 200, 201]);
    expect(results.filter((res) => res.body.data.changed)).toHaveLength(1);
    expect(await db.enrollment.count({ where: { groupId, status: 'ACTIVE' } })).toBe(1);

    const again = await enrol(groupId, student.userId);
    expect(again.status).toBe(200);
    expect(again.body.data.changed).toBe(false);
    expect((await actions()).filter((a) => a === 'enrollment.added')).toHaveLength(1);
    expect(await db.outboxEvent.count({ where: { type: 'enrollment.added' } })).toBe(1);
  });

  it('removing an enrolment removes access immediately, and keeps history', async () => {
    const { groupId } = await courseWithGroup();
    await enrol(groupId, student.userId);
    expect((await as(student).get(`/groups/${groupId}`)).status).toBe(200);

    const removed = await as(admin).post(
      `/groups/${groupId}/enrollments/${student.userId}/remove`,
      { reason: 'Moved to Saturdays' },
    );
    expect(removed.status).toBe(200);
    expect(removed.body.data).toMatchObject({
      changed: true,
      enrollment: { status: 'REMOVED', removalReason: 'Moved to Saturdays' },
    });

    expect((await as(student).get(`/groups/${groupId}`)).status).toBe(404);
    expect((await as(student).get('/users/me/groups')).body.data).toEqual([]);
    expect((await as(student).get('/courses')).body.data).toEqual([]);

    // History: active list is empty; ALL shows the removed row. Re-enrolling works.
    expect((await as(admin).get(`/groups/${groupId}/enrollments`)).body.data).toEqual([]);
    expect(
      (await as(admin).get(`/groups/${groupId}/enrollments?status=ALL`)).body.data,
    ).toHaveLength(1);
    expect((await enrol(groupId, student.userId)).status).toBe(201);
    expect(await db.enrollment.count({ where: { groupId } })).toBe(2);

    const repeat = await as(admin).post(
      `/groups/${groupId}/enrollments/${instructor.userId}/remove`,
    );
    expect(repeat.status).toBe(404);
  });

  it('only students with a usable account can be enrolled', async () => {
    const { groupId } = await courseWithGroup();
    const notStudent = await enrol(groupId, instructor.userId);
    expect(notStudent.status).toBe(422);
    const suspended = await createUser(db, { status: 'SUSPENDED' });
    expect((await enrol(groupId, suspended.id)).status).toBe(422);
    const pending = await createUser(db, { status: 'PENDING_APPROVAL' });
    expect((await enrol(groupId, pending.id)).status).toBe(201);
    expect((await enrol(groupId, '00000000-0000-7000-8000-000000000000')).status).toBe(404);
  });
});

describe('instructor assignments', () => {
  it('assigns once, unassigns, and access follows', async () => {
    const { groupId } = await courseWithGroup();
    expect((await assign(groupId, instructor.userId)).status).toBe(201);
    expect((await assign(groupId, instructor.userId)).body.data.changed).toBe(false);
    expect((await as(instructor).get(`/groups/${groupId}`)).status).toBe(200);

    const removed = await as(admin).post(
      `/groups/${groupId}/instructors/${instructor.userId}/remove`,
    );
    expect(removed.body.data).toMatchObject({ changed: true, assignment: { status: 'REMOVED' } });
    expect((await as(instructor).get(`/groups/${groupId}`)).status).toBe(404);
    expect((await as(instructor).get('/instructor/groups')).body.data).toEqual([]);
    expect((await assign(groupId, student.userId)).status).toBe(422);
  });
});

describe('archiving', () => {
  it('an archived group disappears for its students and instructors, and comes back', async () => {
    const { courseId, groupId } = await courseWithGroup();
    await enrol(groupId, student.userId);
    await assign(groupId, instructor.userId);

    const archived = await as(admin).post(`/groups/${groupId}/archive`);
    expect(archived.body.data).toMatchObject({ changed: true, group: { status: 'ARCHIVED' } });
    expect((await as(admin).post(`/groups/${groupId}/archive`)).body.data.changed).toBe(false);

    expect((await as(student).get(`/groups/${groupId}`)).status).toBe(404);
    expect((await as(student).get('/users/me/groups')).body.data).toEqual([]);
    expect((await as(instructor).get(`/groups/${groupId}/enrollments`)).status).toBe(404);
    expect((await enrol(groupId, student.userId)).status).toBe(422);

    // Admins still see it with ?status=ARCHIVED.
    expect(ids(await as(admin).get(`/groups?courseId=${courseId}`))).toEqual([]);
    expect(ids(await as(admin).get(`/groups?courseId=${courseId}&status=ARCHIVED`))).toEqual([
      groupId,
    ]);

    await as(admin).post(`/groups/${groupId}/restore`);
    expect(ids(await as(student).get('/users/me/groups'))).toEqual([groupId]);
  });

  it('archiving a course archives its groups; restoring a group needs the course back', async () => {
    const { courseId, groupId } = await courseWithGroup();
    await enrol(groupId, student.userId);

    const res = await as(admin).post(`/courses/${courseId}/archive`);
    expect(res.body.data).toMatchObject({ changed: true, course: { status: 'ARCHIVED' } });
    expect((await db.group.findUniqueOrThrow({ where: { id: groupId } })).status).toBe('ARCHIVED');
    expect((await as(student).get('/courses')).body.data).toEqual([]);
    expect((await as(admin).post('/groups', { courseId, name: 'Another' })).body.error.code).toBe(
      'INVALID_STATE_TRANSITION',
    );
    expect((await as(admin).post(`/groups/${groupId}/restore`)).status).toBe(422);

    await as(admin).post(`/courses/${courseId}/restore`);
    expect((await as(admin).post(`/groups/${groupId}/restore`)).status).toBe(200);
    expect(ids(await as(student).get('/users/me/groups'))).toEqual([groupId]);

    expect(await actions()).toEqual(
      expect.arrayContaining(['course.archived', 'course.restored', 'group.restored']),
    );
  });
});

describe('editing', () => {
  it('records only what changed, and ignores a change to the same value', async () => {
    const { courseId, groupId } = await courseWithGroup();
    const renamed = await as(admin).patch(`/courses/${courseId}`, {
      name: '  Car   theory  ',
      description: 'For learner drivers',
    });
    expect(renamed.body.data).toMatchObject({
      name: 'Car theory',
      description: 'For learner drivers',
    });
    await as(admin).patch(`/courses/${courseId}`, { name: 'Car theory' });
    const cleared = await as(admin).patch(`/groups/${groupId}`, { description: '' });
    expect(cleared.body.data.description).toBeNull();

    const updates = await db.auditLog.findMany({
      where: { action: 'course.updated' },
      select: { before: true, after: true },
    });
    expect(updates).toEqual([
      {
        before: { name: 'Car theory test', description: null },
        after: { name: 'Car theory', description: 'For learner drivers' },
      },
    ]);
    expect((await as(admin).patch(`/courses/${courseId}`, {})).status).toBe(400);
    expect((await as(admin).post('/courses', { name: 'x' })).status).toBe(400);
  });

  it('lists and searches courses A to Z', async () => {
    for (const name of ['Motorcycle theory', 'Car theory', 'Hazard perception']) {
      await as(admin).post('/courses', { name });
    }
    const all = await as(admin).get('/courses');
    expect(pluck(all.body.data, 'name')).toEqual([
      'Car theory',
      'Hazard perception',
      'Motorcycle theory',
    ]);
    const found = await as(admin).get('/courses?q=THEORY');
    expect(found.body.meta.total).toBe(2);
  });
});
