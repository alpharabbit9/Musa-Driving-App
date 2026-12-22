import { createHash, randomUUID } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { identityForUser, roomNameForMeeting } from '../../src/infrastructure/livekit/livekit.js';
import { RoomGuard } from '../../src/modules/meetings/room-guard.js';
import { bearer, buildApi, signIn, type SignedIn, type TestApi } from '../helpers/api.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';

/**
 * People who lose access don't stay in a live class, and can't come back with the room ticket
 * they already had (SECURITY §7.11, §7.15; room-guard.ts). A ticket is only a signature to
 * LiveKit, so what matters is what the API does when LiveKit reports the join.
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
let groupId: string;
let id: string;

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

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db, { env: { ...LIVEKIT, ACCESS_TOKEN_TTL_SECONDS: 24 * 3600 } });
  const person = async (role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN', name: string) =>
    signIn(api, (await createUser(db, { roles: [role], name })).phoneE164);
  admin = await person('ADMIN', 'Alex Morgan');
  instructor = await person('INSTRUCTOR', 'Priya Shah');
  student = await person('STUDENT', 'Amelia Clarke');
  groupId = (await as(admin).post('/groups', { name: 'Evenings' })).body.data.id as string;
  await as(admin).post(`/groups/${groupId}/instructors`, { instructorId: instructor.userId });
  await as(admin).post(`/groups/${groupId}/enrollments`, { studentId: student.userId });
  await as(admin).patch('/admin/settings', { videoEnabled: true });
  const created = await as(instructor).post('/meetings', {
    groupId,
    title: 'Road signs',
    type: 'INSTANT',
  });
  id = created.body.data.meeting.id as string;
  await db.meeting.update({
    where: { id },
    data: { providerRoomName: roomNameForMeeting(id) },
  });
});

/** LiveKit lets them in (it only checks the signature) and tells the API. */
async function joins(who: SignedIn, eventId: string = randomUUID(), sessionId = who.sessionId) {
  const identity = identityForUser(who.userId);
  api.rooms.present.set(identity, { micOn: true, sessionId });
  const now = api.clock.now().getTime();
  const raw = JSON.stringify({
    event: 'participant_joined',
    id: eventId,
    createdAt: Math.floor(now / 1000),
    room: { name: roomNameForMeeting(id), sid: 'RM_1' },
    participant: {
      sid: `PA_${randomUUID()}`,
      identity,
      joinedAtMs: String(now),
      attributes: { session: sessionId },
    },
  });
  const jwt = new AccessToken(LIVEKIT.LIVEKIT_API_KEY, LIVEKIT.LIVEKIT_API_SECRET);
  jwt.sha256 = createHash('sha256').update(raw).digest('base64');
  return request(api.app)
    .post('/api/v1/webhooks/livekit')
    .set('content-type', 'application/webhook+json')
    .set('authorization', await jwt.toJwt())
    .send(raw);
}

const inRoom = (who: SignedIn) => api.rooms.present.has(identityForUser(who.userId));
const participant = (action: string) => `/meetings/${id}/participants/${student.userId}/${action}`;

describe('coming back with a ticket from before', () => {
  it('lets people in who still belong there', async () => {
    expect((await joins(student)).status).toBe(200);
    expect((await joins(instructor)).status).toBe(200);
    expect((await joins(admin)).status).toBe(200);
    expect([student, instructor, admin].map(inRoom)).toEqual([true, true, true]);
  });

  it('disconnects a student who was removed for good', async () => {
    await joins(student);
    await as(instructor).post(participant('remove'), { ban: true });
    expect(inRoom(student)).toBe(false);

    await joins(student);
    expect(inRoom(student)).toBe(false);

    await as(instructor).post(participant('unban'));
    await joins(student);
    expect(inRoom(student)).toBe(true);
  });

  it('puts a block back on that the ticket doesn’t know about', async () => {
    await joins(student);
    await as(instructor).patch(participant('permissions'), { mic: false });
    api.rooms.capabilities.clear(); // LiveKit starts again from the old ticket.

    await joins(student);
    expect(api.rooms.capabilities.get(identityForUser(student.userId))?.mic).toBe(false);
    expect(inRoom(student)).toBe(true);
  });

  it('disconnects people after the class has ended', async () => {
    await as(instructor).post(`/meetings/${id}/end`);
    await joins(student);
    expect(inRoom(student)).toBe(false);
  });

  it('asks LiveKit to send the event again when it can’t be reached', async () => {
    await as(instructor).post(participant('remove'), { ban: true });
    api.rooms.failing = true;
    const eventId = randomUUID();
    expect((await joins(student, eventId)).status).toBe(500);

    api.rooms.failing = false;
    expect((await joins(student, eventId)).body).toMatchObject({ duplicate: true });
    expect(inRoom(student)).toBe(false);
  });
});

describe('losing access during a class', () => {
  beforeEach(async () => {
    await joins(student);
    await joins(instructor);
  });

  it('suspending an account', async () => {
    const res = await as(admin).post(`/admin/users/${student.userId}/suspend`, {});
    expect(res.status).toBe(200);
    expect(inRoom(student)).toBe(false);
    expect(inRoom(instructor)).toBe(true);
  });

  it('an admin signing out a lost phone, and the thief’s old ticket', async () => {
    const session = await db.session.findFirstOrThrow({ where: { userId: student.userId } });
    await as(admin).post(`/admin/sessions/${session.id}/revoke`);
    expect(inRoom(student)).toBe(false);

    await joins(student);
    expect(inRoom(student)).toBe(false);
  });

  it('signing out the phone of a teacher who is also on the website', async () => {
    const onWeb = await api.services.sessions.signIn({
      phoneE164: (await db.user.findUniqueOrThrow({ where: { id: instructor.userId } })).phoneE164,
      client: 'WEB',
      device: { platform: 'WEB' },
    });
    const browser = onWeb.me.session.id;
    // Teaching from the laptop: signing out the idle phone doesn't interrupt the class.
    await joins(instructor, randomUUID(), browser);
    await as(admin).post(`/admin/sessions/${instructor.sessionId}/revoke`);
    expect(inRoom(instructor)).toBe(true);

    // The phone's old ticket no longer works, though its owner is still signed in elsewhere.
    await joins(instructor);
    expect(inRoom(instructor)).toBe(false);

    // And the sign-in that is in the class is taken out of it.
    await joins(instructor, randomUUID(), browser);
    await as(admin).post(`/admin/sessions/${browser}/revoke`);
    expect(inRoom(instructor)).toBe(false);
  });

  it('a stolen refresh token being used twice', async () => {
    const refresh = () =>
      request(api.app)
        .post('/api/v1/auth/session/refresh')
        .send({ refreshToken: student.refreshToken });
    expect((await refresh()).status).toBe(200);
    expect((await refresh()).status).toBe(401);
    expect(inRoom(student)).toBe(false);
  });

  it('leaving the group', async () => {
    await as(admin).post(`/groups/${groupId}/enrollments/${student.userId}/remove`);
    expect(inRoom(student)).toBe(false);
  });

  it('an instructor taken off the group', async () => {
    await as(admin).post(`/groups/${groupId}/instructors/${instructor.userId}/remove`);
    expect(inRoom(instructor)).toBe(false);
    expect(inRoom(student)).toBe(true);
  });

  it('still saves the change when LiveKit is down, and the worker catches up', async () => {
    api.rooms.failing = true;
    const res = await as(admin).post(`/admin/users/${student.userId}/suspend`, {});
    expect(res.status).toBe(200);
    expect(inRoom(student)).toBe(true);

    api.rooms.failing = false;
    const guard = new RoomGuard({
      db,
      logger: silentLogger,
      rooms: api.rooms,
      now: api.clock.now,
    });
    expect(await guard.sweep(id)).toBe(1);
    expect(inRoom(student)).toBe(false);
    expect(inRoom(instructor)).toBe(true);
  });
});
