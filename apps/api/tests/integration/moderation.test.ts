import request from 'supertest';
import { TokenVerifier } from 'livekit-server-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { identityForUser } from '../../src/infrastructure/livekit/livekit.js';
import { bearer, buildApi, signIn, type SignedIn, type TestApi } from '../helpers/api.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';

/**
 * Host controls in a live class (plan.md Phase 11) against PostgreSQL. LiveKit is a fake that
 * knows who is in the room (api.rooms.present); joins go through the real access checks.
 */

const LIVEKIT = {
  LIVEKIT_URL: 'wss://musa-test.livekit.cloud',
  LIVEKIT_API_KEY: 'APItestkey',
  LIVEKIT_API_SECRET: 'test_only_livekit_secret_0123456789ab',
} as const;

let db: Database;
let api: TestApi;
let admin: SignedIn;
let instructor: SignedIn;
let otherInstructor: SignedIn;
let student: SignedIn;
let classmate: SignedIn;
let outsider: SignedIn;
let id: string;
let code: string;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

async function person(role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN', name: string) {
  const user = await createUser(db, { roles: [role], name });
  return signIn(api, user.phoneE164);
}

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

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db, { env: { ...LIVEKIT, ACCESS_TOKEN_TTL_SECONDS: 24 * 3600 } });
  admin = await person('ADMIN', 'Alex Morgan');
  instructor = await person('INSTRUCTOR', 'Priya Shah');
  otherInstructor = await person('INSTRUCTOR', 'Daniel Hughes');
  student = await person('STUDENT', 'Amelia Clarke');
  classmate = await person('STUDENT', 'Oliver Bennett');
  outsider = await person('STUDENT', 'Noah Patel');
  const groupId = (await as(admin).post('/groups', { name: 'Evenings' })).body.data.id as string;
  await as(admin).post(`/groups/${groupId}/instructors`, { instructorId: instructor.userId });
  for (const who of [student, classmate]) {
    await as(admin).post(`/groups/${groupId}/enrollments`, { studentId: who.userId });
  }
  await as(admin).patch('/admin/settings', { videoEnabled: true });
  const created = await as(instructor).post('/meetings', {
    groupId,
    title: 'Road signs',
    type: 'INSTANT',
    allowStudentCamera: true,
  });
  id = created.body.data.meeting.id as string;
  code = created.body.data.joinCode.code as string;
  enterRoom(instructor, student, classmate);
});

/** Puts people in the (fake) room with their microphones on. */
function enterRoom(...people: SignedIn[]) {
  for (const who of people) api.rooms.present.set(identityForUser(who.userId), { micOn: true });
}

const join = (who: SignedIn) => as(who).post(`/meetings/${id}/join`, { code });
const on = (who: SignedIn, action: string) =>
  `/meetings/${id}/participants/${who.userId}/${action}`;

async function tokenSources(who: SignedIn): Promise<string[]> {
  const res = await join(who);
  expect(res.body.data.eligible, JSON.stringify(res.body)).toBe(true);
  const claims = await new TokenVerifier(
    LIVEKIT.LIVEKIT_API_KEY,
    LIVEKIT.LIVEKIT_API_SECRET,
  ).verify(res.body.data.connection.token as string);
  return claims.video?.canPublish ? (claims.video.canPublishSources as unknown as string[]) : [];
}

async function auditActions(): Promise<string[]> {
  const rows = await db.auditLog.findMany({
    where: { targetId: id, action: { startsWith: 'participant.' } },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((row) => row.action);
}

describe('who may use the host controls', () => {
  it('refuses students, other instructors and people outside the class', async () => {
    const attempts = [
      (who: SignedIn) => as(who).post(`/meetings/${id}/lock`),
      (who: SignedIn) => as(who).post(`/meetings/${id}/mute-all`),
      (who: SignedIn) => as(who).post(on(classmate, 'mute')),
      (who: SignedIn) => as(who).patch(on(classmate, 'permissions'), { mic: false }),
      (who: SignedIn) => as(who).post(on(classmate, 'remove'), { ban: true }),
      (who: SignedIn) => as(who).post(on(classmate, 'unban')),
      (who: SignedIn) => as(who).get(`/meetings/${id}/controls`),
    ];
    for (const attempt of attempts) {
      expect((await attempt(student)).status).toBe(403);
      expect((await attempt(outsider)).status).toBe(403);
      expect((await attempt(otherInstructor)).status).toBe(404);
    }
    expect(api.rooms.muted).toEqual([]);
    expect(api.rooms.removed).toEqual([]);
    expect(await auditActions()).toEqual([]);
  });

  it('lets the class’s instructor and admins, but never against a host', async () => {
    for (const host of [instructor, admin]) {
      expect((await as(host).post(on(student, 'mute'))).status).toBe(200);
    }
    for (const target of [instructor, admin]) {
      const res = await as(admin).post(on(target, 'remove'), { ban: true });
      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/host/);
    }
    expect(api.rooms.present.has(identityForUser(instructor.userId))).toBe(true);
  });

  it('doesn’t say anything about someone who has nothing to do with the class', async () => {
    const res = await as(instructor).post(on(outsider, 'remove'));
    expect(res.status).toBe(404);
  });

  it('needs the class to be live', async () => {
    await as(instructor).post(`/meetings/${id}/end`);
    for (const res of [
      await as(instructor).post(`/meetings/${id}/lock`),
      await as(instructor).post(`/meetings/${id}/mute-all`),
      await as(instructor).post(on(student, 'remove')),
    ]) {
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('INVALID_STATE_TRANSITION');
    }
  });
});

describe('lock', () => {
  it('stops new joins but not hosts, and can be undone', async () => {
    const locked = await as(instructor).post(`/meetings/${id}/lock`);
    expect(locked.body.data.locked).toBe(true);
    expect((await join(student)).body.data).toMatchObject({
      eligible: false,
      reason: 'MEETING_LOCKED',
    });
    expect((await as(admin).post(`/meetings/${id}/join`)).body.data.eligible).toBe(true);

    // Repeating it changes nothing and isn't logged twice.
    await as(instructor).post(`/meetings/${id}/lock`);
    expect(await db.auditLog.count({ where: { action: 'meeting.locked' } })).toBe(1);

    const unlocked = await as(instructor).post(`/meetings/${id}/unlock`);
    expect(unlocked.body.data.locked).toBe(false);
    expect((await join(student)).body.data.eligible).toBe(true);
    expect(await db.auditLog.count({ where: { action: 'meeting.unlocked' } })).toBe(1);
  });
});

describe('mute', () => {
  it('turns off one student’s microphone or camera', async () => {
    await as(instructor).post(on(student, 'mute'));
    await as(instructor).post(on(student, 'mute'), { source: 'CAMERA' });
    expect(api.rooms.muted.map((m) => [m.room, m.identity, m.source])).toEqual([
      [`meeting-${id}`, identityForUser(student.userId), 'MICROPHONE'],
      [`meeting-${id}`, identityForUser(student.userId), 'CAMERA'],
    ]);
    // Not a block: their next token still allows the microphone.
    expect(await tokenSources(student)).toEqual(['microphone', 'camera']);
    expect(await auditActions()).toEqual(['participant.muted', 'participant.muted']);
  });

  it('turns off every student’s microphone and leaves the host’s on', async () => {
    const res = await as(instructor).post(`/meetings/${id}/mute-all`);
    expect(res.body.data).toEqual({ muted: 2 });
    expect(api.rooms.present.get(identityForUser(instructor.userId))?.micOn).toBe(true);
    expect(api.rooms.present.get(identityForUser(student.userId))?.micOn).toBe(false);
  });

  it('says so when the student isn’t in the class', async () => {
    api.rooms.present.delete(identityForUser(student.userId));
    const res = await as(instructor).post(on(student, 'mute'));
    expect(res.status).toBe(422);
    expect(await auditActions()).toEqual([]);
  });

  it('refuses an unknown source', async () => {
    expect((await as(instructor).post(on(student, 'mute'), { source: 'CHAT' })).status).toBe(400);
  });
});

describe('blocking a student’s microphone or camera', () => {
  it('applies in the room at once and to every later join', async () => {
    const res = await as(instructor).patch(on(student, 'permissions'), { mic: false });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({
      inRoom: true,
      participant: {
        user: { name: 'Amelia Clarke' },
        blocked: { mic: true, camera: false, screenShare: false },
        capabilities: { mic: false, camera: true, screenShare: false },
      },
    });
    expect(api.rooms.capabilities.get(identityForUser(student.userId))).toEqual({
      mic: false,
      camera: true,
      screenShare: false,
    });
    expect(api.rooms.capabilities.has(identityForUser(classmate.userId))).toBe(false);

    // Leaving and joining again doesn't undo it.
    expect(await tokenSources(student)).toEqual(['camera']);
    expect(await tokenSources(classmate)).toEqual(['microphone', 'camera']);

    const controls = await as(instructor).get(`/meetings/${id}/controls`);
    expect(controls.body.data.restricted).toHaveLength(1);

    await as(instructor).patch(on(student, 'permissions'), { mic: true });
    expect(await tokenSources(student)).toEqual(['microphone', 'camera']);
    expect(await auditActions()).toEqual([
      'participant.permissions_changed',
      'participant.permissions_changed',
    ]);
  });

  it('can’t give a student more than the class allows', async () => {
    const res = await as(instructor).patch(on(student, 'permissions'), { screenShare: true });
    expect(res.body.data.participant.capabilities.screenShare).toBe(false);
    expect(await auditActions()).toEqual([]);
  });

  it('refuses an empty change', async () => {
    expect((await as(instructor).patch(on(student, 'permissions'), {})).status).toBe(400);
  });

  it('changing what the class allows reaches students already in it, blocks included', async () => {
    await as(instructor).patch(on(classmate, 'permissions'), { camera: false });
    api.rooms.capabilities.clear();
    const res = await as(instructor).patch(`/meetings/${id}`, { allowStudentMic: false });
    expect(res.status).toBe(200);
    expect(Object.fromEntries(api.rooms.capabilities)).toEqual({
      [identityForUser(student.userId)]: { mic: false, camera: true, screenShare: false },
      [identityForUser(classmate.userId)]: { mic: false, camera: false, screenShare: false },
    });
    // A change to something else doesn't touch anyone's permissions.
    api.rooms.capabilities.clear();
    await as(instructor).patch(`/meetings/${id}`, { title: 'Road signs again' });
    expect(api.rooms.capabilities.size).toBe(0);
  });
});

describe('removing a student', () => {
  it('without a ban, disconnects them and lets them come back', async () => {
    const res = await as(instructor).post(on(student, 'remove'));
    expect(res.body.data).toMatchObject({ inRoom: true, participant: { banned: false } });
    expect(api.rooms.removed).toEqual([
      { room: `meeting-${id}`, identity: identityForUser(student.userId) },
    ]);
    expect((await join(student)).body.data.eligible).toBe(true);
    expect((await as(instructor).post(on(student, 'remove'))).status).toBe(422);
    expect(await auditActions()).toEqual(['participant.removed']);
  });

  it('with a ban, refuses every later join until a host allows them back', async () => {
    const res = await as(instructor).post(on(student, 'remove'), {
      ban: true,
      reason: 'Playing music',
    });
    expect(res.body.data.participant.banned).toBe(true);
    expect((await join(student)).body.data).toMatchObject({ eligible: false, reason: 'BANNED' });
    expect((await join(classmate)).body.data.eligible).toBe(true);

    const log = await db.auditLog.findFirst({ where: { action: 'participant.banned' } });
    expect(log).toMatchObject({
      actorId: instructor.userId,
      metadata: { userId: student.userId, reason: 'Playing music' },
    });

    const back = await as(instructor).post(on(student, 'unban'));
    expect(back.body.data.banned).toBe(false);
    expect((await join(student)).body.data.eligible).toBe(true);

    // And a second ban works after the first was lifted.
    enterRoom(student);
    await as(instructor).post(on(student, 'remove'), { ban: true });
    expect((await join(student)).body.data.reason).toBe('BANNED');
  });

  it('bans someone who has already left', async () => {
    api.rooms.present.delete(identityForUser(student.userId));
    const res = await as(instructor).post(on(student, 'remove'), { ban: true });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ inRoom: false, participant: { banned: true } });
  });
});

describe('when LiveKit doesn’t answer', () => {
  beforeEach(() => {
    api.rooms.failing = true;
  });

  it('never reports something that didn’t happen', async () => {
    for (const res of [
      await as(instructor).post(on(student, 'mute')),
      await as(instructor).post(`/meetings/${id}/mute-all`),
      await as(instructor).post(on(student, 'remove')),
    ]) {
      expect(res.status).toBe(503);
    }
    expect(await auditActions()).toEqual([]);
  });

  it('keeps bans and blocks, so repeating the action finishes the job', async () => {
    const ban = await as(instructor).post(on(student, 'remove'), { ban: true });
    expect(ban.status).toBe(503);
    expect(ban.body.error.message).toMatch(/can’t join again/);
    expect((await join(student)).body.data.reason).toBe('BANNED');
    expect((await as(instructor).patch(on(classmate, 'permissions'), { mic: false })).status).toBe(
      503,
    );
    expect(await tokenSources(classmate)).toEqual(['camera']);

    api.rooms.failing = false;
    expect((await as(instructor).post(on(student, 'remove'), { ban: true })).status).toBe(200);
    expect(api.rooms.removed).toHaveLength(1);
    expect(await db.auditLog.count({ where: { action: 'participant.banned' } })).toBe(1);
  });
});
