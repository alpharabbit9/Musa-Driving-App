import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { runCleanup } from '../../src/jobs/cleanup.js';
import { ERASED_PHONE_PREFIX } from '../../src/modules/admin/admin-privacy.service.js';
import { bearer, buildApi, signIn, type SignedIn, type TestApi } from '../helpers/api.js';
import {
  connectTestDb,
  createGroup,
  createSession,
  createUser,
  resetDatabase,
} from '../helpers/db.js';
import { FakeObjectStorage, fakeImage } from '../helpers/fake-storage.js';
import { silentLogger } from '../helpers/test-app.js';

/**
 * plan.md Phase 8: profile photos (A13), UK GDPR export and erasure, and retention cleanup,
 * through the real API and PostgreSQL with in-memory object storage.
 */

const DAY = 24 * 3600 * 1000;

let db: Database;
let api: TestApi;
let storage: FakeObjectStorage;
let admin: SignedIn;
let student: SignedIn;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(db);
  storage = new FakeObjectStorage();
  api = buildApi(db, { fileStorage: storage });
  const adminUser = await createUser(db, { roles: ['ADMIN'], name: 'Alex Morgan' });
  const studentUser = await createUser(db, { roles: ['STUDENT'], name: 'Sam Patel' });
  admin = await signIn(api, adminUser.phoneE164);
  student = await signIn(api, studentUser.phoneE164);
});

const me = (who: SignedIn) => ({
  get: (path: string) =>
    request(api.app)
      .get(`/api/v1/users/me${path}`)
      .set(...bearer(who.accessToken)),
  post: (path: string, body?: object) =>
    request(api.app)
      .post(`/api/v1/users/me${path}`)
      .set(...bearer(who.accessToken))
      .send(body),
  put: (path: string, body?: object) =>
    request(api.app)
      .put(`/api/v1/users/me${path}`)
      .set(...bearer(who.accessToken))
      .send(body),
  delete: (path: string) =>
    request(api.app)
      .delete(`/api/v1/users/me${path}`)
      .set(...bearer(who.accessToken)),
});

const adminCall = (method: 'get' | 'post' | 'patch', path: string, body?: object) => {
  const req = request(api.app)
    [method](`/api/v1/admin${path}`)
    .set(...bearer(admin.accessToken));
  return body ? req.send(body) : req;
};

/** Starts an upload, "PUTs" the bytes and confirms. Returns the confirm response. */
async function uploadPhoto(who: SignedIn, bytes: Buffer, contentType = 'image/jpeg') {
  const started = await me(who).post('/photo/upload-url', {
    contentType,
    sizeBytes: bytes.length,
  });
  expect(started.status).toBe(201);
  const { fileId } = started.body.data as { fileId: string };
  const file = await db.file.findUniqueOrThrow({ where: { id: fileId } });
  storage.put(file.storageKey, bytes, contentType);
  return { fileId, key: file.storageKey, res: await me(who).put('/photo', { fileId }) };
}

// ---------------------------------------------------------------------------------------------

describe('profile photos', () => {
  it('signs an upload for exactly the declared type and size', async () => {
    const res = await me(student).post('/photo/upload-url', {
      contentType: 'image/png',
      sizeBytes: 5000,
    });
    expect(res.status).toBe(201);
    const data = res.body.data as {
      fileId: string;
      upload: { method: string; url: string; headers: Record<string, string> };
    };
    expect(data.upload.method).toBe('PUT');
    expect(data.upload.headers).toEqual({ 'Content-Type': 'image/png', 'Content-Length': '5000' });
    const file = await db.file.findUniqueOrThrow({ where: { id: data.fileId } });
    expect(file).toMatchObject({ status: 'PENDING_UPLOAD', purpose: 'PROFILE_PHOTO' });
    expect(file.storageKey).toBe(`profile-photos/${student.userId}/${data.fileId}.png`);
  });

  it('rejects other types and anything over 2 MB', async () => {
    const gif = await me(student).post('/photo/upload-url', {
      contentType: 'image/gif',
      sizeBytes: 100,
    });
    expect(gif.status).toBe(400);
    const big = await me(student).post('/photo/upload-url', {
      contentType: 'image/jpeg',
      sizeBytes: 2 * 1024 * 1024 + 1,
    });
    expect(big.status).toBe(400);
  });

  it('sets the photo, returns a signed read URL and replaces the old one', async () => {
    const first = await uploadPhoto(student, fakeImage('jpeg'));
    expect(first.res.status).toBe(200);
    const profile = first.res.body.data as { photoUrl: string | null };
    expect(profile.photoUrl).toContain(first.key);

    const fetched = await me(student).get('');
    expect((fetched.body.data as { photoUrl: string }).photoUrl).toContain(first.key);

    const second = await uploadPhoto(student, fakeImage('webp', 2048), 'image/webp');
    expect(second.res.status).toBe(200);
    expect(storage.objects.has(first.key)).toBe(false);
    expect(storage.objects.has(second.key)).toBe(true);
    const old = await db.file.findUniqueOrThrow({ where: { id: first.fileId } });
    expect(old.status).toBe('DELETED');

    const audit = await db.auditLog.findMany({
      where: { targetId: student.userId, action: 'user.updated' },
    });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain('profile-photos');
  });

  it('refuses a file that is not really an image, or not the declared size', async () => {
    const fake = await uploadPhoto(student, fakeImage('text'));
    expect(fake.res.status).toBe(422);
    expect(fake.res.body.error.code).toBe('FILE_INVALID');
    expect(storage.objects.has(fake.key)).toBe(false);

    const started = await me(student).post('/photo/upload-url', {
      contentType: 'image/jpeg',
      sizeBytes: 500,
    });
    const { fileId } = started.body.data as { fileId: string };
    const file = await db.file.findUniqueOrThrow({ where: { id: fileId } });
    storage.put(file.storageKey, fakeImage('jpeg', 900), 'image/jpeg');
    const wrongSize = await me(student).put('/photo', { fileId });
    expect(wrongSize.status).toBe(422);
  });

  it('says when the upload never arrived, and cannot confirm twice', async () => {
    const started = await me(student).post('/photo/upload-url', {
      contentType: 'image/jpeg',
      sizeBytes: 1024,
    });
    const { fileId } = started.body.data as { fileId: string };
    const missing = await me(student).put('/photo', { fileId });
    expect(missing.status).toBe(422);
    expect(missing.body.error.code).toBe('FILE_INVALID');

    const done = await uploadPhoto(student, fakeImage('jpeg'));
    expect(done.res.status).toBe(200);
    const again = await me(student).put('/photo', { fileId: done.fileId });
    expect(again.status).toBe(422);
    expect(again.body.error.code).toBe('INVALID_STATE_TRANSITION');
  });

  it("cannot confirm someone else's upload", async () => {
    const started = await me(admin).post('/photo/upload-url', {
      contentType: 'image/jpeg',
      sizeBytes: 1024,
    });
    const { fileId } = started.body.data as { fileId: string };
    const res = await me(student).put('/photo', { fileId });
    expect(res.status).toBe(404);
  });

  it('removes the photo', async () => {
    const done = await uploadPhoto(student, fakeImage('png'), 'image/png');
    const res = await me(student).delete('/photo');
    expect(res.status).toBe(200);
    expect((res.body.data as { photoUrl: unknown }).photoUrl).toBeNull();
    expect(storage.objects.has(done.key)).toBe(false);
  });

  it('answers 503 when no storage is configured', async () => {
    const plain = buildApi(db);
    const who = await signIn(plain, (await createUser(db)).phoneE164);
    const res = await request(plain.app)
      .post('/api/v1/users/me/photo/upload-url')
      .set(...bearer(who.accessToken))
      .send({ contentType: 'image/jpeg', sizeBytes: 100 });
    expect(res.status).toBe(503);
    const profile = await request(plain.app)
      .get('/api/v1/users/me')
      .set(...bearer(who.accessToken));
    expect((profile.body.data as { photoUrl: unknown }).photoUrl).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------

/** One finished class the student attended, with a corrected time and a removal on record. */
async function attendedClass(): Promise<void> {
  const group = await createGroup(db, 'Tuesday evenings');
  const startsAt = new Date('2026-11-03T18:00:00Z');
  const endsAt = new Date('2026-11-03T19:00:00Z');
  const { id: meetingId } = await db.meeting.create({
    data: {
      title: 'Road signs',
      groupId: group.id,
      hostId: admin.userId,
      createdById: admin.userId,
      type: 'SCHEDULED',
      status: 'ENDED',
      startsAt,
      endsAt,
      startedAt: startsAt,
      endedAt: endsAt,
    },
  });
  const userId = student.userId;
  await db.attendanceSession.create({
    data: {
      meetingId,
      userId,
      joinedAt: startsAt,
      leftAt: endsAt,
      source: 'MANUAL_CORRECTION',
      correctionReason: 'Sam phoned to say the app crashed',
      correctedById: admin.userId,
    },
  });
  await db.attendanceSummary.create({
    data: {
      meetingId,
      userId,
      attendedSeconds: 3600,
      meetingSeconds: 3600,
      percentage: 100,
      thresholdPercent: 75,
      result: 'PRESENT',
      calculatedAt: endsAt,
    },
  });
  await db.meetingRestriction.create({
    data: { meetingId, userId, type: 'MIC_BLOCKED', reason: 'Noisy', createdById: admin.userId },
  });
}

describe('data export', () => {
  it('includes attendance, join and leave times, and class blocks', async () => {
    await attendedClass();
    const res = await adminCall('get', `/users/${student.userId}/export`);
    expect(res.body.data).toMatchObject({
      attendance: [
        {
          result: 'PRESENT',
          percentage: 100,
          thresholdPercent: 75,
          meeting: { title: 'Road signs' },
        },
      ],
      attendanceTimes: [
        {
          joinedAt: '2026-11-03T18:00:00.000Z',
          leftAt: '2026-11-03T19:00:00.000Z',
          correctionReason: 'Sam phoned to say the app crashed',
        },
      ],
      classRestrictions: [{ type: 'MIC_BLOCKED', reason: 'Noisy' }],
    });
  });

  it('returns what is held about a person, without secrets, and audits it', async () => {
    await db.notification.create({
      data: { userId: student.userId, type: 'announcement', title: 'Hello', body: 'Welcome' },
    });
    const res = await adminCall('get', `/users/${student.userId}/export`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const data = res.body.data as Record<string, unknown> & {
      account: { name: string; phoneE164: string };
      sessions: unknown[];
      notifications: unknown[];
    };
    expect(data.account.name).toBe('Sam Patel');
    expect(data.sessions.length).toBeGreaterThan(0);
    expect(data.notifications).toHaveLength(1);
    const text = JSON.stringify(data);
    expect(text).not.toMatch(/refreshTokenHash|codeHash|ipHash|token"/);

    const audit = await db.auditLog.findFirst({ where: { action: 'user.data_exported' } });
    expect(audit).toMatchObject({ actorId: admin.userId, targetId: student.userId });
  });

  it('is admin only', async () => {
    const res = await request(api.app)
      .get(`/api/v1/admin/users/${student.userId}/export`)
      .set(...bearer(student.accessToken));
    expect(res.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------------------------

describe('erasure', () => {
  it('refuses active accounts and your own', async () => {
    const active = await adminCall('post', `/users/${student.userId}/erase`);
    expect(active.status).toBe(422);
    const self = await adminCall('post', `/users/${admin.userId}/erase`);
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe('ERASE_NOT_ALLOWED');
  });

  it('keeps the attendance record but clears what was written about the person', async () => {
    await attendedClass();
    await adminCall('post', `/users/${student.userId}/deactivate`, { reason: 'Left' });
    expect((await adminCall('post', `/users/${student.userId}/erase`)).status).toBe(200);
    const where = { userId: student.userId };
    expect(await db.attendanceSummary.count({ where })).toBe(1);
    expect(await db.attendanceSession.findFirstOrThrow({ where })).toMatchObject({
      source: 'MANUAL_CORRECTION',
      correctionReason: null,
    });
    expect((await db.meetingRestriction.findFirstOrThrow({ where })).reason).toBeNull();
  });

  it('erases a deactivated account, keeps an anonymous record and cannot be undone', async () => {
    const photo = await uploadPhoto(student, fakeImage('jpeg'));
    await db.notification.create({
      data: { userId: student.userId, type: 'announcement', title: 'Hi', body: 'There' },
    });
    const off = await adminCall('post', `/users/${student.userId}/deactivate`, {
      reason: 'Left the course',
    });
    expect(off.status).toBe(200);

    const res = await adminCall('post', `/users/${student.userId}/erase`);
    expect(res.status).toBe(200);
    const body = res.body.data as {
      changed: boolean;
      user: { name: unknown; erasedAt: string | null; phoneE164: string; status: string };
    };
    expect(body.changed).toBe(true);
    expect(body.user.name).toBeNull();
    expect(body.user.erasedAt).not.toBeNull();
    expect(body.user.phoneE164.startsWith(ERASED_PHONE_PREFIX)).toBe(true);

    const row = await db.user.findUniqueOrThrow({ where: { id: student.userId } });
    expect(row).toMatchObject({ name: null, statusReason: null, profilePhotoId: null });
    expect(await db.session.count({ where: { userId: student.userId } })).toBe(0);
    expect(await db.notification.count({ where: { userId: student.userId } })).toBe(0);
    expect(await db.file.count({ where: { ownerId: student.userId } })).toBe(0);
    expect(storage.objects.has(photo.key)).toBe(false);

    const again = await adminCall('post', `/users/${student.userId}/erase`);
    expect((again.body.data as { changed: boolean }).changed).toBe(false);

    const reactivate = await adminCall('post', `/users/${student.userId}/reactivate`);
    expect(reactivate.status).toBe(422);

    const audit = await db.auditLog.findMany({
      where: { targetId: student.userId, action: 'account.erased' },
    });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('Sam Patel');
  });
});

describe('the activity log after erasure', () => {
  it('loses the name and typed reasons, and keeps what happened', async () => {
    await adminCall('patch', `/users/${student.userId}`, { name: 'Samira Patel' });
    await adminCall('post', `/users/${student.userId}/suspend`, { reason: 'Samira was rude' });
    await db.auditLog.create({
      data: {
        actorId: admin.userId,
        action: 'attendance.corrected',
        targetType: 'attendance_session',
        metadata: { userId: student.userId, reason: 'Samira phoned' },
      },
    });
    await adminCall('post', `/users/${student.userId}/deactivate`, { reason: 'Samira left' });
    const before = await db.auditLog.findMany({ orderBy: { id: 'asc' } });
    expect(JSON.stringify(before)).toContain('Samira');

    expect((await adminCall('post', `/users/${student.userId}/erase`)).status).toBe(200);

    const after = await db.auditLog.findMany({ orderBy: { id: 'asc' } });
    expect(JSON.stringify(after)).not.toMatch(/Samira|Sam Patel/);
    expect(after).toHaveLength(before.length + 1);
    const facts = (rows: typeof before) =>
      rows.map((r) => [r.id, r.actorId, r.action, r.targetId, r.createdAt]);
    expect(facts(after).slice(0, before.length)).toEqual(facts(before));
  });

  it('can be edited in no other way', async () => {
    await adminCall('patch', `/users/${student.userId}`, { name: 'Samira Patel' });
    await expect(db.$executeRaw`UPDATE audit_logs SET after = '{}'`).rejects.toThrow(/append-only/);
    // Even a transaction that opted in can't change who did what.
    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('musa.personal_data_erasure', 'on', true)`;
        await tx.$executeRaw`UPDATE audit_logs SET action = 'something.else'`;
      }),
    ).rejects.toThrow(/append-only/);
  });
});

// ---------------------------------------------------------------------------------------------

describe('deleting your own account', () => {
  const deleteMe = (who: SignedIn) =>
    request(api.app)
      .delete('/api/v1/auth/me')
      .set(...bearer(who.accessToken));

  it('signs a student out, erases them and lets the number register again', async () => {
    const group = await createGroup(db, 'Tuesday evenings');
    await db.enrollment.create({ data: { studentId: student.userId, groupId: group.id } });
    const photo = await uploadPhoto(student, fakeImage('jpeg'));
    const { phoneE164 } = await db.user.findUniqueOrThrow({ where: { id: student.userId } });

    expect((await deleteMe(student)).status).toBe(204);

    const row = await db.user.findUniqueOrThrow({ where: { id: student.userId } });
    expect(row).toMatchObject({ name: null, status: 'DEACTIVATED' });
    expect(row.erasedAt).not.toBeNull();
    expect(storage.objects.has(photo.key)).toBe(false);
    expect(await db.enrollment.count({ where: { status: 'ACTIVE' } })).toBe(0);
    expect(JSON.stringify(await db.auditLog.findMany())).not.toContain('Sam Patel');
    // The old sign-in is dead.
    const old = await me(student).get('');
    expect(old.status).toBe(401);

    const again = await signIn(api, phoneE164);
    expect(again.userId).not.toBe(student.userId);
  });

  it('works while waiting for approval', async () => {
    const applicant = await signIn(api, '+447700900555');
    expect((await deleteMe(applicant)).status).toBe(204);
    const row = await db.user.findUniqueOrThrow({ where: { id: applicant.userId } });
    expect(row.erasedAt).not.toBeNull();
  });

  it('refuses instructors and admins, and changes nothing', async () => {
    const instructor = await createUser(db, { roles: ['INSTRUCTOR'], name: 'Ben Ward' });
    const signedIn = await signIn(api, instructor.phoneE164);
    for (const who of [admin, signedIn]) {
      const res = await deleteMe(who);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('ERASE_NOT_ALLOWED');
    }
    const row = await db.user.findUniqueOrThrow({ where: { id: instructor.id } });
    expect(row).toMatchObject({ status: 'ACTIVE', name: 'Ben Ward' });
    expect((await me(signedIn).get('')).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------

describe('retention cleanup', () => {
  const clean = () => runCleanup({ db, logger: silentLogger, now: api.clock.now, storage });

  it('uses the admin retention settings for notifications, sessions and security events', async () => {
    const now = api.clock.now().getTime();
    await db.notification.createMany({
      data: [
        {
          userId: student.userId,
          type: 'x',
          title: 'old',
          body: 'b',
          createdAt: new Date(now - 40 * DAY),
        },
        {
          userId: student.userId,
          type: 'x',
          title: 'new',
          body: 'b',
          createdAt: new Date(now - 5 * DAY),
        },
      ],
    });
    await db.securityEvent.create({
      data: { type: 'test', severity: 'INFO', createdAt: new Date(now - 100 * DAY) },
    });
    const other = await createUser(db);
    const old = await createSession(db, other.id, { createdAt: new Date(now - 60 * DAY) });
    await db.session.update({
      where: { id: old.id },
      data: { revokedAt: new Date(now - 40 * DAY), revocationReason: 'LOGOUT' },
    });

    // Defaults (365 / 90 / 365 days) keep everything above.
    const first = await clean();
    expect(first).toMatchObject({ notifications: 0, sessions: 0, securityEvents: 0 });

    await request(api.app)
      .patch('/api/v1/admin/settings')
      .set(...bearer(admin.accessToken))
      .send({
        notificationRetentionDays: 30,
        sessionRetentionDays: 30,
        securityEventRetentionDays: 90,
      })
      .expect(200);

    const second = await clean();
    expect(second).toMatchObject({ notifications: 1, sessions: 1, securityEvents: 1 });
    expect(await db.notification.count()).toBe(1);
    expect(await db.securityEvent.count({ where: { type: 'test' } })).toBe(0);
  });

  it('erases rejected registrations after their retention period, as the system', async () => {
    const now = api.clock.now().getTime();
    const oldReject = await createUser(db, { status: 'REJECTED', name: 'Old Applicant' });
    const newReject = await createUser(db, { status: 'REJECTED', name: 'New Applicant' });
    const deactivated = await createUser(db, { status: 'DEACTIVATED', name: 'Kept Person' });
    await db.user.updateMany({
      where: { id: { in: [oldReject.id, deactivated.id] } },
      data: { statusChangedAt: new Date(now - 200 * DAY) },
    });
    await db.user.update({
      where: { id: newReject.id },
      data: { statusChangedAt: new Date(now - 10 * DAY) },
    });

    const result = await clean();
    expect(result.rejectedAccountsErased).toBe(1);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: oldReject.id } })).erasedAt,
    ).not.toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { id: newReject.id } })).name).toBe(
      'New Applicant',
    );
    expect((await db.user.findUniqueOrThrow({ where: { id: deactivated.id } })).name).toBe(
      'Kept Person',
    );
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'account.erased' } });
    expect(audit.actorId).toBeNull();
    expect(audit.metadata).toMatchObject({ systemActor: 'worker:cleanup' });

    expect((await clean()).rejectedAccountsErased).toBe(0);
  });

  it('removes abandoned uploads and replaced photos, objects first', async () => {
    const replaced = await uploadPhoto(student, fakeImage('jpeg'));
    const current = await uploadPhoto(student, fakeImage('jpeg'));
    // The replaced object is already gone; put it back to prove cleanup deletes it too.
    storage.put(replaced.key, fakeImage('jpeg'), 'image/jpeg');

    const started = await me(student).post('/photo/upload-url', {
      contentType: 'image/jpeg',
      sizeBytes: 1024,
    });
    const abandonedId = (started.body.data as { fileId: string }).fileId;
    const abandoned = await db.file.findUniqueOrThrow({ where: { id: abandonedId } });
    storage.put(abandoned.storageKey, fakeImage('jpeg'), 'image/jpeg');

    // A fresh pending upload is left alone.
    let result = await clean();
    expect(result.files).toBe(1);
    expect(storage.objects.has(replaced.key)).toBe(false);
    expect(storage.objects.has(abandoned.storageKey)).toBe(true);

    // The database stamps the new upload with the real time, while the test clock starts on a
    // fixed date, so move the clock to two days after *now*, not two days after its start.
    api.clock.advance(Date.now() - api.clock.now().getTime() + 2 * DAY);
    storage.failDeletes.add(abandoned.storageKey);
    result = await clean();
    expect(result.files).toBe(0);
    expect(await db.file.count({ where: { id: abandonedId } })).toBe(1);

    storage.failDeletes.clear();
    result = await clean();
    expect(result.files).toBe(1);
    expect(await db.file.count({ where: { id: abandonedId } })).toBe(0);
    expect(storage.objects.has(current.key)).toBe(true);
    expect(await db.file.count({ where: { id: current.fileId } })).toBe(1);
  });
});
