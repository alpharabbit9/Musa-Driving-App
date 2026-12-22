import request from 'supertest';
import { TokenVerifier } from 'livekit-server-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { endOverdueMeetings } from '../../src/modules/meetings/meeting-lifecycle.js';
import { bearer, buildApi, signIn, type SignedIn, type TestApi } from '../helpers/api.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';

/**
 * plan.md Phase 10 against PostgreSQL: the class join hands out LiveKit room tokens whose room,
 * identity and permissions come from the server; starting a class opens its room and ending it
 * closes the room. LiveKit itself is a recording fake (api.rooms); tokens are checked with the
 * LiveKit SDK's own verifier. The clock starts at 10:00 London time on 8 December 2026.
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
let student: SignedIn;
let outsider: SignedIn;
let groupId: string;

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
  api = buildApi(db, { env: { ...LIVEKIT, ACCESS_TOKEN_TTL_SECONDS: 24 * 3600 } });
  admin = await person(['ADMIN'], 'Alex Morgan');
  instructor = await person(['INSTRUCTOR'], 'Priya Shah');
  student = await person(['STUDENT'], 'Amelia Clarke');
  outsider = await person(['STUDENT'], 'Noah Patel');
  groupId = (await as(admin).post('/groups', { name: 'Evenings' })).body.data.id;
  await as(admin).post(`/groups/${groupId}/instructors`, { instructorId: instructor.userId });
  await as(admin).post(`/groups/${groupId}/enrollments`, { studentId: student.userId });
  await setVideo(true);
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

function setLondonTime(hhmm: string): void {
  const target = new Date(`2026-12-08T${hhmm}:00.000Z`).getTime();
  api.clock.advance(target - api.clock.now().getTime());
}

async function setVideo(on: boolean) {
  const res = await as(admin).patch('/admin/settings', { videoEnabled: on });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function schedule(overrides: Record<string, unknown> = {}) {
  const res = await as(instructor).post('/meetings', {
    groupId,
    title: 'Road signs',
    type: 'SCHEDULED',
    startsAtLocal: '2026-12-08T10:30',
    durationMinutes: 60,
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.data.meeting.id as string, code: res.body.data.joinCode.code as string };
}

/** A scheduled class, started by its instructor at 10:20. */
async function liveClass(overrides: Record<string, unknown> = {}) {
  const meeting = await schedule(overrides);
  setLondonTime('10:20');
  expect((await as(instructor).post(`/meetings/${meeting.id}/start`)).status).toBe(200);
  return meeting;
}

const join = (who: SignedIn, meetingId: string, body: object = {}) =>
  as(who).post(`/meetings/${meetingId}/join`, body);

async function claims(token: string) {
  return new TokenVerifier(LIVEKIT.LIVEKIT_API_KEY, LIVEKIT.LIVEKIT_API_SECRET).verify(token);
}

describe('room tokens', () => {
  it('gives an eligible student a token for this class’s room, with only what the class allows', async () => {
    const { id, code } = await liveClass();
    const res = await join(student, id, { code });
    expect(res.status).toBe(200);
    const connection = res.body.data.connection;
    expect(connection).toMatchObject({
      url: LIVEKIT.LIVEKIT_URL,
      room: `meeting-${id}`,
      identity: `user:${student.userId}`,
      expiresAt: '2026-12-08T10:30:00.000Z',
    });

    const token = await claims(connection.token as string);
    expect(token.sub).toBe(`user:${student.userId}`);
    expect(token.name).toBe('Amelia Clarke');
    expect(token.attributes).toEqual({ role: 'student', session: student.sessionId });
    expect(token.video).toMatchObject({
      room: `meeting-${id}`,
      roomJoin: true,
      canSubscribe: true,
      canPublishData: true,
      canPublish: true,
      canPublishSources: ['microphone'],
    });
    expect(token.video?.roomAdmin).toBeFalsy();
    expect(token.video?.canUpdateOwnMetadata).toBeFalsy();
    // Valid for 10 minutes (LiveKit stamps it with the real clock).
    const exp = (token as { exp?: number }).exp ?? 0;
    expect(exp * 1000 - Date.now()).toBeGreaterThan(590_000);
    expect(exp * 1000 - Date.now()).toBeLessThanOrEqual(600_000);
  });

  it('follows the class’s settings: camera allowed, or nothing at all', async () => {
    const camera = await liveClass({ allowStudentCamera: true });
    const withCamera = await join(student, camera.id, { code: camera.code });
    expect((await claims(withCamera.body.data.connection.token as string)).video).toMatchObject({
      canPublish: true,
      canPublishSources: ['microphone', 'camera'],
    });

    const silent = await schedule({ allowStudentMic: false, startsAtLocal: '2026-12-08T10:40' });
    await as(instructor).post(`/meetings/${silent.id}/start`);
    const listenOnly = await join(student, silent.id, { code: silent.code });
    const video = (await claims(listenOnly.body.data.connection.token as string)).video;
    expect(video).toMatchObject({ canPublish: false, canSubscribe: true, canPublishData: true });
    expect(video?.canPublishSources ?? []).toEqual([]);
  });

  it('gives hosts camera, microphone and screen share, but never room-admin rights', async () => {
    const { id } = await liveClass();
    for (const host of [instructor, admin]) {
      const res = await join(host, id);
      expect(res.body.data.role).toBe('HOST');
      const token = await claims(res.body.data.connection.token as string);
      expect(token.attributes).toEqual({ role: 'host', session: host.sessionId });
      expect(token.video).toMatchObject({
        canPublish: true,
        canPublishSources: ['microphone', 'camera', 'screen_share'],
      });
      expect(token.video?.roomAdmin).toBeFalsy();
    }
  });

  it('never lets the client choose the room, identity or role', async () => {
    const { id, code } = await liveClass();
    // Anything but the code is refused outright.
    for (const extra of [
      { room: 'another-room' },
      { identity: `user:${admin.userId}` },
      { role: 'HOST' },
      { isHost: true },
    ]) {
      expect((await join(student, id, { code, ...extra })).status).toBe(400);
    }
    const res = await join(student, id, { code });
    const token = await claims(res.body.data.connection.token as string);
    expect(token.sub).toBe(`user:${student.userId}`);
    expect(token.video?.room).toBe(`meeting-${id}`);
    expect(token.video?.canPublishSources).toEqual(['microphone']);
  });

  it('lets students in as soon as the host starts early', async () => {
    const { id, code } = await schedule({ startsAtLocal: '2026-12-08T11:00' });
    setLondonTime('10:10');
    expect((await join(student, id, { code })).body.data.reason).toBe('NOT_OPEN_YET');
    await as(instructor).post(`/meetings/${id}/start`);
    expect((await join(student, id, { code })).body.data).toMatchObject({
      eligible: true,
      reason: null,
    });
  });

  it('gives no token to anyone who can’t join', async () => {
    const { id, code } = await liveClass();
    const wrong = await join(student, id, { code: 'ABCD-EFGH' });
    expect(wrong.body.data).toMatchObject({ eligible: false, connection: null });
    const notInGroup = await join(outsider, id, { code });
    expect(notInGroup.body.data).toMatchObject({ reason: 'NOT_ENROLLED', connection: null });
  });

  it('gives no token before the class is live, not even to its host', async () => {
    const { id, code } = await schedule();
    setLondonTime('10:20');
    const early = await join(student, id, { code });
    expect(early.body.data).toMatchObject({ eligible: true, connection: null });
    expect((await join(instructor, id)).body.data).toMatchObject({
      eligible: true,
      role: 'HOST',
      connection: null,
    });
  });

  it('gives no token while video is switched off', async () => {
    const { id, code } = await liveClass();
    await setVideo(false);
    expect((await join(student, id, { code })).body.data).toMatchObject({
      eligible: true,
      connection: null,
    });
    const detail = await as(student).get(`/meetings/${id}`);
    expect(detail.body.data.features).toEqual({ videoEnabled: false });
  });

  it('gives no token to a revoked session or a suspended account', async () => {
    const { id, code } = await liveClass();
    await as(admin).post(`/admin/sessions/${student.sessionId}/revoke`);
    expect((await join(student, id, { code })).status).toBe(401);

    const phone = (await db.user.findUniqueOrThrow({ where: { id: student.userId } })).phoneE164;
    const again = await signIn(api, phone);
    await as(admin).post(`/admin/users/${student.userId}/suspend`, { reason: 'Office' });
    const res = await join(again, id, { code });
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(res.status).toBeLessThanOrEqual(403);
    expect(JSON.stringify(res.body)).not.toContain('token"');
  });
});

describe('room lifecycle', () => {
  it('opens the room when the class starts, sized for the class, and names it', async () => {
    const { id } = await liveClass({ capacity: 40 });
    expect(api.rooms.opened).toEqual([{ room: `meeting-${id}`, maxParticipants: 50 }]);
    const row = await db.meeting.findUniqueOrThrow({ where: { id } });
    expect(row.providerRoomName).toBe(`meeting-${id}`);
  });

  it('opens the room of an instant class straight away', async () => {
    const res = await as(instructor).post('/meetings', {
      groupId,
      title: 'Quick revision',
      type: 'INSTANT',
      durationMinutes: 30,
    });
    const id = res.body.data.meeting.id as string;
    expect(api.rooms.opened).toEqual([{ room: `meeting-${id}`, maxParticipants: 160 }]);
  });

  it('still starts the class when LiveKit doesn’t answer', async () => {
    api.rooms.failing = true;
    const { id, code } = await liveClass();
    const row = await db.meeting.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('LIVE');
    // The first join opens the room instead (LiveKit creates it on connect).
    expect((await join(student, id, { code })).body.data.connection).not.toBeNull();
  });

  it('closes the room, disconnecting everyone, when the class ends', async () => {
    const { id } = await liveClass();
    await as(instructor).post(`/meetings/${id}/end`);
    expect(api.rooms.closed).toEqual([`meeting-${id}`]);
  });

  it('closes the room of a class ended by the safety net', async () => {
    const { id } = await liveClass({ durationMinutes: 30 });
    setLondonTime('11:31');
    const deps = {
      db,
      logger: silentLogger,
      now: api.clock.now,
      graceMinutes: 30,
      rooms: api.rooms,
    };
    expect(await endOverdueMeetings(deps)).toBe(1);
    expect(api.rooms.closed).toEqual([`meeting-${id}`]);
  });

  it('names the room on the first join of a class started before video existed', async () => {
    const { id, code } = await liveClass();
    await db.meeting.update({ where: { id }, data: { providerRoomName: null } });
    await join(student, id, { code });
    const row = await db.meeting.findUniqueOrThrow({ where: { id } });
    expect(row.providerRoomName).toBe(`meeting-${id}`);
  });
});

describe('the video setting', () => {
  it('can be switched on once LiveKit is configured, and not before', async () => {
    const settings = await as(admin).get('/admin/settings');
    expect(settings.body.data.videoAvailable).toBe(true);

    const bare = buildApi(db);
    const bareAdmin = await signIn(
      bare,
      (await createUser(db, { roles: ['ADMIN'], name: 'Sam Jones' })).phoneE164,
    );
    const refused = await request(bare.app)
      .patch('/api/v1/admin/settings')
      .set(...bearer(bareAdmin.accessToken))
      .send({ videoEnabled: true });
    expect(refused.status).toBe(422);
  });
});
