import { TokenVerifier } from 'livekit-server-sdk';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { bearer, buildApi, signIn, type SignedIn, type TestApi } from '../helpers/api.js';
import { connectTestDb, createUser, nextPhone, resetDatabase } from '../helpers/db.js';
import { FakeObjectStorage, fakeImage } from '../helpers/fake-storage.js';

/**
 * Where other people see someone's profile photo: their group, their class and its attendance,
 * the live room, and an admin's records. The link goes only where the name already goes, so
 * the rules about who sees whom are the ones the groups, meetings and attendance tests cover.
 */

const LIVEKIT = {
  LIVEKIT_URL: 'wss://musa-test.livekit.cloud',
  LIVEKIT_API_KEY: 'APItestkey',
  LIVEKIT_API_SECRET: 'test_only_livekit_secret_0123456789ab',
} as const;

let db: Database;
let api: TestApi;
let storage: FakeObjectStorage;
let admin: SignedIn;
let instructor: SignedIn;
let student: SignedIn;
let outsider: SignedIn;
let groupId: string;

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
  send: (method: 'post' | 'put' | 'patch' | 'delete', path: string, body: object = {}) =>
    request(api.app)
      [method](`/api/v1${path}`)
      .set(...bearer(who.accessToken))
      .send(body),
});

async function person(role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN', name: string) {
  const user = await createUser(db, { roles: [role], name });
  return signIn(api, user.phoneE164);
}

/** Gives someone a photo the way the app does, and returns its storage key. */
async function addPhoto(who: SignedIn): Promise<string> {
  const bytes = fakeImage('jpeg');
  const started = await as(who).send('post', '/users/me/photo/upload-url', {
    contentType: 'image/jpeg',
    sizeBytes: bytes.length,
  });
  const { fileId } = started.body.data as { fileId: string };
  const file = await db.file.findUniqueOrThrow({ where: { id: fileId } });
  storage.put(file.storageKey, bytes, 'image/jpeg');
  expect((await as(who).send('put', '/users/me/photo', { fileId })).status).toBe(200);
  return file.storageKey;
}

beforeEach(async () => {
  await resetDatabase(db);
  storage = new FakeObjectStorage();
  api = buildApi(db, {
    env: { ...LIVEKIT, ACCESS_TOKEN_TTL_SECONDS: 24 * 3600 },
    fileStorage: storage,
  });
  admin = await person('ADMIN', 'Alex Morgan');
  instructor = await person('INSTRUCTOR', 'Priya Shah');
  student = await person('STUDENT', 'Amelia Clarke');
  outsider = await person('STUDENT', 'Noah Patel');
  groupId = (await as(admin).send('post', '/groups', { name: 'Evenings' })).body.data.id;
  await as(admin).send('post', `/groups/${groupId}/instructors`, {
    instructorId: instructor.userId,
  });
  await as(admin).send('post', `/groups/${groupId}/enrollments`, { studentId: student.userId });
  await as(admin).send('patch', '/admin/settings', { videoEnabled: true });
});

async function startedClass() {
  const created = await as(instructor).send('post', '/meetings', {
    groupId,
    title: 'Road signs',
    type: 'INSTANT',
    durationMinutes: 60,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.data.meeting.id as string;
  await as(instructor).send('post', `/meetings/${id}/start`);
  return { id, code: created.body.data.joinCode.code as string };
}

describe('photos of other people', () => {
  it('shows the instructor to their students, and students to their instructor', async () => {
    const teacherKey = await addPhoto(instructor);
    const studentKey = await addPhoto(student);

    const mine = await as(student).get('/users/me/groups');
    expect(mine.body.data[0].instructors[0].photoUrl).toContain(teacherKey);
    const group = await as(student).get(`/groups/${groupId}`);
    expect(group.body.data.instructors[0].photoUrl).toContain(teacherKey);

    const list = await as(instructor).get(`/groups/${groupId}/enrollments`);
    expect(list.body.data[0].student).toMatchObject({ id: student.userId, phoneE164: null });
    expect(list.body.data[0].student.photoUrl).toContain(studentKey);
  });

  it('shows the host on a class, and every student on its attendance', async () => {
    const teacherKey = await addPhoto(instructor);
    const studentKey = await addPhoto(student);
    const { id } = await startedClass();

    const detail = await as(student).get(`/meetings/${id}`);
    expect(detail.body.data.host.photoUrl).toContain(teacherKey);

    const attendance = await as(instructor).get(`/meetings/${id}/attendance`);
    expect(attendance.status).toBe(200);
    expect(attendance.body.data.students[0].user.photoUrl).toContain(studentKey);
  });

  it('shows admins everyone’s photo', async () => {
    const key = await addPhoto(student);
    const users = await as(admin).get('/admin/users?pageSize=50');
    const people = users.body.data as { id: string; photoUrl: string | null }[];
    expect(people.find((p) => p.id === student.userId)?.photoUrl).toContain(key);
    expect(people.find((p) => p.id === instructor.userId)?.photoUrl).toBeNull();
    const one = await as(admin).get(`/admin/users/${student.userId}`);
    expect(one.body.data.photoUrl).toContain(key);
  });

  it('puts a link that outlasts the class in the room ticket', async () => {
    const key = await addPhoto(student);
    const { id, code } = await startedClass();
    const res = await as(student).send('post', `/meetings/${id}/join`, { code });
    const token = await new TokenVerifier(
      LIVEKIT.LIVEKIT_API_KEY,
      LIVEKIT.LIVEKIT_API_SECRET,
    ).verify(res.body.data.connection.token as string);
    expect(token.attributes).toEqual({
      role: 'student',
      session: student.sessionId,
      photo: `https://storage.test/files/${key}?X-Amz-Expires=43200`,
    });
  });

  it('shows nothing to someone outside the group, and nothing after the photo is removed', async () => {
    await addPhoto(instructor);
    expect((await as(outsider).get(`/groups/${groupId}`)).status).toBe(404);
    expect((await as(outsider).get('/users/me/groups')).body.data).toEqual([]);

    expect((await as(instructor).send('delete', '/users/me/photo')).status).toBe(200);
    const group = await as(student).get(`/groups/${groupId}`);
    expect(group.body.data.instructors[0].photoUrl).toBeNull();
  });
});

describe('a photo while signing up', () => {
  it('lets an applicant add their own photo, which the school sees when reviewing', async () => {
    const phone = nextPhone();
    const applicant = await signIn(api, phone);
    await as(applicant).send('patch', '/auth/registration', { name: 'Ella Brown' });
    const key = await addPhoto(applicant);

    const queue = await as(admin).get('/admin/registrations');
    const waiting = (queue.body.data as { id: string; photoUrl: string | null }[]).find(
      (p) => p.id === applicant.userId,
    );
    expect(waiting?.photoUrl).toContain(key);

    // The photo routes are the only /users routes open to them.
    const profile = await as(applicant).get('/users/me');
    expect(profile.status).toBe(403);
    expect(profile.body.error.code).toBe('ACCOUNT_PENDING_APPROVAL');

    // They can change their mind before approval.
    expect((await as(applicant).send('delete', '/users/me/photo')).status).toBe(200);
    const replaced = await addPhoto(applicant);
    expect(storage.objects.has(key)).toBe(false);

    // Approved, they sign in again with a full session and keep it.
    await as(admin).send('post', `/admin/registrations/${applicant.userId}/approve`);
    const approved = await signIn(api, phone);
    const mine = await as(approved).get('/users/me');
    expect(mine.status).toBe(200);
    expect(mine.body.data.photoUrl).toContain(replaced);
  });

  it('still refuses suspended accounts', async () => {
    const user = await createUser(db, { roles: ['STUDENT'], name: 'Liam Hughes' });
    const signedIn = await signIn(api, user.phoneE164);
    await db.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });

    const res = await as(signedIn).send('post', '/users/me/photo/upload-url', {
      contentType: 'image/jpeg',
      sizeBytes: 1000,
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });
});
