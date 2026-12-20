import { createHash } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import {
  identityForUser,
  roomNameForMeeting,
  type RoomParticipant,
  type RoomStateProvider,
} from '../../src/infrastructure/livekit/livekit.js';
import { reconcileAttendance } from '../../src/modules/attendance/attendance-reconciliation.js';
import { bearer, buildApi, signIn, type TestApi } from '../helpers/api.js';
import { connectTestDb, createGroup, createUser, resetDatabase } from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';

/**
 * plan.md Phase 11 against PostgreSQL: LiveKit's signed webhooks → attendance intervals →
 * summaries, and the clean-up job. Covers ATTENDANCE_SYSTEM §9 end to end: duplicates,
 * out-of-order events, reconnects, crashes without a leave, the class ending with people still
 * connected, and "pending" while no minimum percentage is set.
 *
 * The class runs 60 minutes from T0 (the test clock's start). Times below are minutes from T0.
 */

const LIVEKIT = {
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'test_only_livekit_secret_0123456789ab',
} as const;

let db: Database;
let api: TestApi;
let T0: number;
let meetingId: string;
let room: string;
let host: { id: string };
let admin: { id: string; phoneE164: string };
let amelia: { id: string };
let oliver: { id: string };
let noShow: { id: string };
let eventCounter = 0;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db, { env: LIVEKIT });
  T0 = api.clock.now().getTime();
  [admin, host, amelia, oliver, noShow] = await Promise.all([
    createUser(db, { roles: ['ADMIN'], name: 'Alex Morgan' }),
    createUser(db, { roles: ['INSTRUCTOR'], name: 'Priya Shah' }),
    createUser(db, { roles: ['STUDENT'], name: 'Amelia Clarke' }),
    createUser(db, { roles: ['STUDENT'], name: 'Oliver Bennett' }),
    createUser(db, { roles: ['STUDENT'], name: 'Sam Patel' }),
  ]);
  const group = await createGroup(db, 'Tuesday evenings');
  for (const student of [amelia, oliver, noShow]) {
    await db.enrollment.create({
      data: { studentId: student.id, groupId: group.id, enrolledAt: new Date(T0 - 86_400_000) },
    });
  }
  const meeting = await db.meeting.create({
    data: {
      title: 'Road signs',
      groupId: group.id,
      hostId: host.id,
      createdById: admin.id,
      type: 'SCHEDULED',
      status: 'LIVE',
      startsAt: at(0),
      endsAt: at(60),
      startedAt: at(0),
    },
    select: { id: true },
  });
  meetingId = meeting.id;
  room = roomNameForMeeting(meetingId);
  await db.meeting.update({ where: { id: meetingId }, data: { providerRoomName: room } });
});

// Helpers -------------------------------------------------------------------------------------

function at(minutes: number): Date {
  return new Date(T0 + minutes * 60_000);
}

/** Moves the test clock to `minutes` after T0 (webhooks must be fresh). */
function clockTo(minutes: number): void {
  api.clock.advance(at(minutes).getTime() - api.clock.now().getTime());
}

interface Who {
  id: string;
}

function participantEvent(
  type: 'participant_joined' | 'participant_left' | 'participant_connection_aborted',
  who: Who | string,
  sid: string,
  joinedMinute: number,
  occurredMinute: number,
  roomName = room,
) {
  return {
    event: type,
    id: `EV_${++eventCounter}`,
    createdAt: Math.floor(at(occurredMinute).getTime() / 1000),
    room: { name: roomName, sid: 'RM_1' },
    participant: {
      sid,
      identity: typeof who === 'string' ? who : identityForUser(who.id),
      joinedAtMs: String(at(joinedMinute).getTime()),
    },
  };
}

const joined = (who: Who | string, sid: string, minute: number, roomName?: string) =>
  participantEvent('participant_joined', who, sid, minute, minute, roomName);
const left = (who: Who, sid: string, joinedMinute: number, minute: number) =>
  participantEvent('participant_left', who, sid, joinedMinute, minute);
const roomFinished = (minute: number) => ({
  event: 'room_finished',
  id: `EV_${++eventCounter}`,
  createdAt: Math.floor(at(minute).getTime() / 1000),
  room: { name: room, sid: 'RM_1' },
});

async function sign(body: object, secret: string = LIVEKIT.LIVEKIT_API_SECRET) {
  const raw = JSON.stringify(body);
  const jwt = new AccessToken(LIVEKIT.LIVEKIT_API_KEY, secret);
  jwt.sha256 = createHash('sha256').update(raw).digest('base64');
  return { raw, authorization: await jwt.toJwt() };
}

/** Signs and posts one event at the clock's current time. */
async function send(body: object, secret?: string) {
  const { raw, authorization } = await sign(body, secret);
  return request(api.app)
    .post('/api/v1/webhooks/livekit')
    .set('content-type', 'application/webhook+json')
    .set('authorization', authorization)
    .send(raw);
}

/** Sends at the event's own time, like LiveKit does. */
async function deliver(body: { createdAt: number; [key: string]: unknown }) {
  clockTo((body.createdAt * 1000 - T0) / 60_000);
  const res = await send(body);
  expect(res.status).toBe(200);
  return res.body as { ok: boolean; duplicate: boolean };
}

async function endClass(minute = 60) {
  await db.meeting.update({
    where: { id: meetingId },
    data: { status: 'ENDED', endedAt: at(minute) },
  });
}

async function setThreshold(value: number | null) {
  await db.platformSetting.upsert({
    where: { key: 'attendanceThresholdPercent' },
    create: { key: 'attendanceThresholdPercent', value: value as never },
    update: { value: value as never },
  });
}

class FakeRooms implements RoomStateProvider {
  present: RoomParticipant[] | null = null;
  failing = false;
  async participants(): Promise<RoomParticipant[] | null> {
    if (this.failing) throw new Error('connect ECONNREFUSED');
    return Promise.resolve(this.present);
  }
}

/** Runs the clean-up job at `minute`. */
async function reconcile(minute: number, rooms?: RoomStateProvider, extra: object = {}) {
  clockTo(minute);
  return reconcileAttendance({
    db,
    logger: silentLogger,
    now: api.clock.now,
    ...(rooms ? { rooms } : {}),
    ...extra,
  });
}

async function intervalsOf(who: Who) {
  return db.attendanceSession.findMany({
    where: { meetingId, userId: who.id },
    orderBy: { joinedAt: 'asc' },
    select: {
      joinedAt: true,
      leftAt: true,
      source: true,
      needsReview: true,
      providerParticipantSid: true,
    },
  });
}

async function summaryOf(who: Who) {
  const summary = await db.attendanceSummary.findUnique({
    where: { meetingId_userId: { meetingId, userId: who.id } },
  });
  return summary
    ? {
        attendedSeconds: summary.attendedSeconds,
        meetingSeconds: summary.meetingSeconds,
        percentage: Number(summary.percentage),
        threshold: summary.thresholdPercent === null ? null : Number(summary.thresholdPercent),
        result: summary.result,
        needsReview: summary.needsReview,
      }
    : null;
}

// The receiver --------------------------------------------------------------------------------

describe('POST /webhooks/livekit', () => {
  it('is mounted whenever LiveKit is configured, without the spike', async () => {
    const res = await send(joined(amelia, 'PA_1', 0));
    expect(res.status).toBe(200);
    const off = buildApi(db, {
      env: { LIVEKIT_URL: undefined, LIVEKIT_API_KEY: undefined, LIVEKIT_API_SECRET: undefined },
    });
    const missing = await request(off.app)
      .post('/api/v1/webhooks/livekit')
      .set('content-type', 'application/webhook+json')
      .send('{}');
    expect(missing.status).toBe(404);
  });

  it('rejects a bad signature, records a security event and changes nothing', async () => {
    const res = await send(joined(amelia, 'PA_1', 0), 'an_attacker_does_not_know_the_secret');
    expect(res.status).toBe(401);
    expect(await db.securityEvent.count({ where: { type: 'webhook.signature_invalid' } })).toBe(1);
    expect(await db.attendanceEvent.count()).toBe(0);
    expect(await db.attendanceSession.count()).toBe(0);
  });

  it('stores every verified event once, with what it did', async () => {
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(joined(amelia, 'PA_X', 1, 'some-other-room'));
    await deliver(joined('user:not-an-account', 'PA_Y', 2));
    await deliver({ ...roomFinished(3), event: 'track_published' });

    const receipts = await db.attendanceEvent.findMany({
      orderBy: { receivedAt: 'asc' },
      select: { eventType: true, status: true, errorCode: true, meetingId: true, userId: true },
    });
    expect(receipts).toEqual([
      {
        eventType: 'participant_joined',
        status: 'PROCESSED',
        errorCode: null,
        meetingId,
        userId: amelia.id,
      },
      {
        eventType: 'participant_joined',
        status: 'IGNORED',
        errorCode: 'UNKNOWN_ROOM',
        meetingId: null,
        userId: amelia.id,
      },
      {
        eventType: 'participant_joined',
        status: 'IGNORED',
        errorCode: 'UNKNOWN_PARTICIPANT',
        meetingId,
        userId: null,
      },
      {
        eventType: 'track_published',
        status: 'IGNORED',
        errorCode: 'NOT_TRACKED',
        meetingId,
        userId: null,
      },
    ]);
  });
});

// Intervals -----------------------------------------------------------------------------------

describe('attendance intervals', () => {
  it('records a normal join and leave', async () => {
    await deliver(joined(amelia, 'PA_1', 5));
    await deliver(left(amelia, 'PA_1', 5, 50));
    expect(await intervalsOf(amelia)).toEqual([
      {
        joinedAt: at(5),
        leftAt: at(50),
        source: 'WEBHOOK',
        needsReview: false,
        providerParticipantSid: 'PA_1',
      },
    ]);
  });

  it('acknowledges a repeated event without a second side effect', async () => {
    const event = joined(amelia, 'PA_1', 5);
    expect(await deliver(event)).toEqual({ ok: true, duplicate: false });
    expect(await deliver(event)).toEqual({ ok: true, duplicate: true });
    // The same connection reported again under a new event id is also recorded once.
    await deliver({ ...joined(amelia, 'PA_1', 5), createdAt: event.createdAt + 3 });
    const leave = left(amelia, 'PA_1', 5, 30);
    await deliver(leave);
    await deliver(leave);
    expect(await intervalsOf(amelia)).toHaveLength(1);
    expect(await db.attendanceEvent.count()).toBe(3);
  });

  it('handles a copy of the same event arriving at the same moment', async () => {
    const event = joined(amelia, 'PA_1', 5);
    clockTo(5);
    const responses = await Promise.all([send(event), send(event), send(event)]);
    expect(responses.map((res) => res.status)).toEqual([200, 200, 200]);
    expect(responses.filter((res) => res.body.duplicate === false)).toHaveLength(1);
    expect(await intervalsOf(amelia)).toHaveLength(1);
  });

  it('copes with a leave that arrives before its join', async () => {
    const join = joined(amelia, 'PA_1', 10);
    const leave = left(amelia, 'PA_1', 10, 12);
    await deliver(leave);
    await deliver(join);
    expect(await intervalsOf(amelia)).toEqual([
      expect.objectContaining({ joinedAt: at(10), leftAt: at(12), needsReview: false }),
    ]);
    const lateJoin = await db.attendanceEvent.findFirst({
      where: { eventType: 'participant_joined' },
      select: { status: true, errorCode: true },
    });
    expect(lateJoin).toEqual({ status: 'IGNORED', errorCode: 'ALREADY_RECORDED' });
  });

  it('copes with a join and a leave processed at the same moment', async () => {
    clockTo(12);
    await Promise.all([send(joined(amelia, 'PA_1', 10)), send(left(amelia, 'PA_1', 10, 12))]);
    expect(await intervalsOf(amelia)).toEqual([
      expect.objectContaining({ joinedAt: at(10), leftAt: at(12) }),
    ]);
  });

  it('records each reconnect as its own interval', async () => {
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(left(amelia, 'PA_1', 0, 20));
    await deliver(joined(amelia, 'PA_2', 21));
    await deliver(left(amelia, 'PA_2', 21, 40));
    await deliver(joined(amelia, 'PA_3', 42));
    await deliver(left(amelia, 'PA_3', 42, 60));
    expect((await intervalsOf(amelia)).map((i) => [i.joinedAt, i.leftAt])).toEqual([
      [at(0), at(20)],
      [at(21), at(40)],
      [at(42), at(60)],
    ]);
  });

  it('ends a connection whose leave never came when the same person reconnects', async () => {
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(joined(amelia, 'PA_2', 25));
    expect((await intervalsOf(amelia)).map((i) => [i.joinedAt, i.leftAt])).toEqual([
      [at(0), at(25)],
      [at(25), null],
    ]);
    // The real leave turns up after all, and its earlier time wins.
    await deliver(left(amelia, 'PA_1', 0, 24));
    expect((await intervalsOf(amelia))[0]?.leftAt).toEqual(at(24));
  });

  it('closes everyone still connected when the room finishes', async () => {
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(joined(oliver, 'PA_2', 3));
    await deliver(roomFinished(58));
    expect((await intervalsOf(amelia))[0]?.leftAt).toEqual(at(58));
    expect((await intervalsOf(oliver))[0]?.leftAt).toEqual(at(58));
    // A join that only arrives after the room finished can't stay open.
    await deliver({
      ...joined(noShow, 'PA_3', 57),
      createdAt: Math.floor(at(59).getTime() / 1000),
    });
    expect((await intervalsOf(noShow))[0]?.leftAt).toEqual(at(58));
  });
});

// Results -------------------------------------------------------------------------------------

describe('attendance results', () => {
  it('works out everyone’s result once the class has ended, leaving out staff', async () => {
    await setThreshold(75);
    await deliver(joined(host, 'PA_H', 0));
    await deliver(joined(admin, 'PA_A', 2));
    await deliver(joined(amelia, 'PA_1', 1)); // late join
    await deliver(joined(oliver, 'PA_2', 0));
    await deliver(left(oliver, 'PA_2', 0, 30)); // early leave
    await deliver(roomFinished(60));
    await endClass(60);

    // Not before LiveKit's last events have had time to arrive.
    expect((await reconcile(61, new FakeRooms())).finalised).toBe(0);
    expect((await reconcile(63, new FakeRooms())).finalised).toBe(1);

    expect(await summaryOf(amelia)).toEqual({
      attendedSeconds: 59 * 60,
      meetingSeconds: 3600,
      percentage: 98.33,
      threshold: 75,
      result: 'PRESENT',
      needsReview: false,
    });
    expect(await summaryOf(oliver)).toMatchObject({ percentage: 50, result: 'ABSENT' });
    expect(await summaryOf(noShow)).toMatchObject({ attendedSeconds: 0, result: 'ABSENT' });
    expect(await summaryOf(host)).toBeNull();
    expect(await summaryOf(admin)).toBeNull();

    // Running it again changes nothing.
    expect((await reconcile(70, new FakeRooms())).checked).toBe(0);
  });

  it('counts a tenth of the class as present when no admin has set a minimum', async () => {
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(left(amelia, 'PA_1', 0, 6));
    await deliver(joined(oliver, 'PA_2', 0));
    await deliver(left(oliver, 'PA_2', 0, 5));
    await endClass(60);
    await reconcile(65, new FakeRooms());

    expect(await summaryOf(amelia)).toMatchObject({
      percentage: 10,
      threshold: 10,
      result: 'PRESENT',
    });
    expect(await summaryOf(oliver)).toMatchObject({ percentage: 8.33, result: 'ABSENT' });
  });

  it('shows "pending" while the minimum is cleared, then decides', async () => {
    await setThreshold(null);
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(left(amelia, 'PA_1', 0, 60));
    await endClass(60);
    await reconcile(65, new FakeRooms());
    expect(await summaryOf(amelia)).toMatchObject({
      percentage: 100,
      threshold: null,
      result: 'PENDING',
    });

    // The admin sets the minimum through the settings screen.
    const signedIn = await signIn(api, admin.phoneE164);
    const res = await request(api.app)
      .patch('/api/v1/admin/settings')
      .set(...bearer(signedIn.accessToken))
      .send({ attendanceThresholdPercent: 80 });
    expect(res.status).toBe(200);

    await reconcile(70, new FakeRooms());
    expect(await summaryOf(amelia)).toMatchObject({ threshold: 80, result: 'PRESENT' });
    expect(await summaryOf(noShow)).toMatchObject({ threshold: 80, result: 'ABSENT' });

    // A later change doesn't rewrite a class that was already decided.
    await request(api.app)
      .patch('/api/v1/admin/settings')
      .set(...bearer(signedIn.accessToken))
      .send({ attendanceThresholdPercent: 90 });
    await reconcile(75, new FakeRooms());
    expect(await summaryOf(amelia)).toMatchObject({ threshold: 80 });
  });

  it('counts someone still connected when the class ended up to the end', async () => {
    await setThreshold(75);
    await deliver(joined(amelia, 'PA_1', 0));
    await endClass(60);
    const rooms = new FakeRooms();
    rooms.present = [{ sid: 'PA_1', identity: identityForUser(amelia.id) }];

    const report = await reconcile(63, rooms);
    expect(report).toMatchObject({ finalised: 1, closedAtEnd: 1, markedForReview: 0 });
    expect(await intervalsOf(amelia)).toEqual([
      expect.objectContaining({ leftAt: at(60), source: 'RECONCILIATION', needsReview: false }),
    ]);
    expect(await summaryOf(amelia)).toMatchObject({ percentage: 100, result: 'PRESENT' });
  });

  it('never invents time for an app that crashed without leaving', async () => {
    await setThreshold(75);
    await deliver(joined(amelia, 'PA_1', 0));
    await endClass(60);
    // LiveKit has no record of the connection (its "left" webhook was lost).
    const rooms = new FakeRooms();
    rooms.present = [];

    expect(await reconcile(62, rooms)).toMatchObject({ finalised: 1, markedForReview: 1 });
    expect(await intervalsOf(amelia)).toEqual([
      expect.objectContaining({
        leftAt: at(0),
        source: 'RECONCILIATION',
        needsReview: true,
      }),
    ]);
    expect(await summaryOf(amelia)).toMatchObject({
      attendedSeconds: 0,
      result: 'PENDING',
      needsReview: true,
    });

    // LiveKit's retry of the lost webhook (still inside the 5-minute replay window) arrives
    // after the class was finalised: the real time replaces the guess and the result is
    // decided at once.
    clockTo(62.5);
    expect((await send(left(amelia, 'PA_1', 0, 58))).status).toBe(200);
    expect(await intervalsOf(amelia)).toEqual([
      expect.objectContaining({ leftAt: at(58), source: 'WEBHOOK', needsReview: false }),
    ]);
    expect(await summaryOf(amelia)).toMatchObject({
      percentage: 96.67,
      result: 'PRESENT',
      needsReview: false,
    });
  });

  it('flags a drop-out during a live class, and the late leave corrects it', async () => {
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(joined(oliver, 'PA_2', 0));
    const rooms = new FakeRooms();
    rooms.present = [{ sid: 'PA_2', identity: identityForUser(oliver.id) }];

    expect(await reconcile(20, rooms)).toMatchObject({ markedForReview: 1, finalised: 0 });
    expect((await intervalsOf(amelia))[0]).toMatchObject({ needsReview: true });
    // Oliver is still there: untouched.
    expect((await intervalsOf(oliver))[0]).toMatchObject({ leftAt: null, needsReview: false });

    await deliver(left(amelia, 'PA_1', 0, 19));
    expect((await intervalsOf(amelia))[0]).toMatchObject({ leftAt: at(19), needsReview: false });
  });

  it('leaves alone someone who joins while LiveKit is being asked', async () => {
    await deliver(joined(amelia, 'PA_1', 0));
    const rooms: RoomStateProvider = {
      participants: async () => {
        // LiveKit answered just before Oliver came in; his join is recorded first.
        await deliver(joined(oliver, 'PA_2', 20));
        return [{ sid: 'PA_1', identity: identityForUser(amelia.id) }];
      },
    };
    expect(await reconcile(20, rooms)).toMatchObject({ markedForReview: 0 });
    expect((await intervalsOf(oliver))[0]).toMatchObject({ leftAt: null, needsReview: false });
  });

  it('waits while LiveKit can’t be reached, then finalises for review', async () => {
    await setThreshold(75);
    await deliver(joined(amelia, 'PA_1', 0));
    await endClass(60);
    const rooms = new FakeRooms();
    rooms.failing = true;

    expect(await reconcile(63, rooms)).toMatchObject({ deferred: 1, finalised: 0 });
    expect(await intervalsOf(amelia)).toEqual([expect.objectContaining({ leftAt: null })]);

    expect(await reconcile(125, rooms)).toMatchObject({ finalised: 1, markedForReview: 1 });
    expect(await summaryOf(amelia)).toMatchObject({ result: 'PENDING', needsReview: true });
  });

  it('uses the class’s actual (shortened) length', async () => {
    await setThreshold(75);
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(left(amelia, 'PA_1', 0, 30));
    await endClass(30);
    await reconcile(35, new FakeRooms());
    expect(await summaryOf(amelia)).toMatchObject({
      meetingSeconds: 1800,
      percentage: 100,
      result: 'PRESENT',
    });
  });

  it('works out nothing for a cancelled class', async () => {
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(left(amelia, 'PA_1', 0, 5));
    await db.meeting.update({
      where: { id: meetingId },
      data: { status: 'CANCELLED', cancelledAt: at(6), startedAt: null },
    });
    await reconcile(70, new FakeRooms());
    expect(await db.attendanceSummary.count()).toBe(0);
  });

  it('keeps a removed student’s record for a class they were enrolled for', async () => {
    await setThreshold(75);
    await deliver(joined(amelia, 'PA_1', 0));
    await deliver(left(amelia, 'PA_1', 0, 60));
    await endClass(60);
    // Removed from the group after the class.
    await db.enrollment.updateMany({
      where: { studentId: amelia.id },
      data: { status: 'REMOVED', removedAt: at(62) },
    });
    await reconcile(65, new FakeRooms());
    expect(await summaryOf(amelia)).toMatchObject({ result: 'PRESENT' });
  });
});
