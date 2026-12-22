import { createHash, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { AccessToken, TokenVerifier } from 'livekit-server-sdk';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { identityForUser, roomNameForMeeting } from '../../src/infrastructure/livekit/livekit.js';
import { createLogger } from '../../src/infrastructure/logger/logger.js';
import { generateOpenApiDocument } from '../../src/openapi/document.js';
import {
  bearer,
  buildApi,
  lastCode,
  signIn,
  testApiEnv,
  verifyFor,
  type SignedIn,
  type TestApi,
} from '../helpers/api.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';

/**
 * The 15 scenarios of SECURITY.md §7, by number, through the whole API, followed by checks that
 * cover every route at once. Edge cases of each scenario live with their module's own tests.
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
let studentPhone: string;
let groupId: string;
let meetingId: string;
let joinCode: string;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

function call(
  who: Pick<SignedIn, 'accessToken'> | null,
  method: Method,
  path: string,
  body?: object,
) {
  const req = request(api.app)[method](`/api/v1${path}`);
  if (who) void req.set(...bearer(who.accessToken));
  return body ? req.send(body) : req;
}

const person = async (role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN', name: string) => {
  const user = await createUser(db, { roles: [role], name });
  return { phone: user.phoneE164, signedIn: await signIn(api, user.phoneE164) };
};

beforeEach(async () => {
  await resetDatabase(db);
  api = buildApi(db, { env: { ...LIVEKIT, ACCESS_TOKEN_TTL_SECONDS: 24 * 3600 } });
  admin = (await person('ADMIN', 'Alex Morgan')).signedIn;
  instructor = (await person('INSTRUCTOR', 'Priya Shah')).signedIn;
  otherInstructor = (await person('INSTRUCTOR', 'Tom Reed')).signedIn;
  const amelia = await person('STUDENT', 'Amelia Clarke');
  student = amelia.signedIn;
  studentPhone = amelia.phone;

  groupId = (await call(admin, 'post', '/groups', { name: 'Evenings' })).body.data.id as string;
  await call(admin, 'post', `/groups/${groupId}/instructors`, { instructorId: instructor.userId });
  await call(admin, 'post', `/groups/${groupId}/enrollments`, { studentId: student.userId });
  await call(admin, 'patch', '/admin/settings', { videoEnabled: true });
  const created = await call(instructor, 'post', '/meetings', {
    groupId,
    title: 'Road signs',
    type: 'INSTANT',
  });
  meetingId = created.body.data.meeting.id as string;
  joinCode = created.body.data.joinCode.code as string;
  await db.meeting.update({
    where: { id: meetingId },
    data: { providerRoomName: roomNameForMeeting(meetingId) },
  });
});

const join = (who: SignedIn, code = joinCode, id = meetingId) =>
  call(who, 'post', `/meetings/${id}/join`, { code });

/** A LiveKit webhook, signed with `secret`. */
async function webhook(
  event: object,
  options: { secret?: string; sign?: boolean } = {},
): Promise<request.Response> {
  const raw = JSON.stringify(event);
  const token = new AccessToken(
    LIVEKIT.LIVEKIT_API_KEY,
    options.secret ?? LIVEKIT.LIVEKIT_API_SECRET,
  );
  token.sha256 = createHash('sha256').update(raw).digest('base64');
  const req = request(api.app)
    .post('/api/v1/webhooks/livekit')
    .set('content-type', 'application/webhook+json');
  if (options.sign !== false) void req.set('authorization', await token.toJwt());
  return req.send(raw);
}

const joinedEvent = (who: SignedIn, id: string = randomUUID()) => {
  const seconds = Math.floor(api.clock.now().getTime() / 1000);
  return {
    event: 'participant_joined',
    id,
    createdAt: seconds,
    room: { name: roomNameForMeeting(meetingId), sid: 'RM_1' },
    participant: {
      sid: `PA_${id.slice(0, 8)}`,
      identity: identityForUser(who.userId),
      joinedAt: seconds,
    },
  };
};

describe('SECURITY.md §7', () => {
  it('1. a suspended user can’t sign in with a correct code', async () => {
    await call(admin, 'post', `/admin/users/${student.userId}/suspend`, { reason: 'Fees' });
    api.clock.advance(61_000);

    const res = await verifyFor(api, studentPhone);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect(JSON.stringify(res.body)).not.toContain('accessToken');
    expect(await db.session.count({ where: { userId: student.userId, revokedAt: null } })).toBe(0);
  });

  it('2. a pending student gets no class or group data, even with a real code', async () => {
    const pendingUser = await createUser(db, { status: 'PENDING_APPROVAL', name: 'New Person' });
    const pending = await signIn(api, pendingUser.phoneE164);

    for (const path of ['/groups', '/meetings', `/meetings/${meetingId}`, '/users/me/groups']) {
      const res = await call(pending, 'get', path);
      expect(res.status, path).toBe(403);
    }
    expect((await join(pending)).status).toBe(403);
  });

  it('3. a student can’t read another student’s record', async () => {
    const other = (await person('STUDENT', 'Ben Ward')).signedIn;
    await call(admin, 'post', `/groups/${groupId}/enrollments`, { studentId: other.userId });

    const paths = [
      `/admin/users/${other.userId}`,
      `/admin/users/${other.userId}/export`,
      `/attendance/students/${other.userId}`,
      `/meetings/${meetingId}/attendance/${other.userId}`,
      `/meetings/${meetingId}/attendance`,
      `/groups/${groupId}/enrollments`,
    ];
    for (const path of paths) {
      const res = await call(student, 'get', path);
      expect([403, 404], path).toContain(res.status);
      expect(JSON.stringify(res.body), path).not.toContain('Ben Ward');
    }
  });

  it('4. an instructor can’t manage a class outside their groups', async () => {
    const tries: [Method, string, object?][] = [
      ['get', `/meetings/${meetingId}`],
      ['patch', `/meetings/${meetingId}`, { title: 'Taken over' }],
      ['post', `/meetings/${meetingId}/end`],
      ['post', `/meetings/${meetingId}/join-codes`],
      ['post', `/meetings/${meetingId}/lock`],
      ['post', `/meetings/${meetingId}/participants/${student.userId}/remove`, { ban: true }],
      ['get', `/meetings/${meetingId}/attendance`],
      ['post', '/meetings', { groupId, title: 'Mine now', type: 'INSTANT' }],
    ];
    for (const [method, path, body] of tries) {
      const res = await call(otherInstructor, method, path, body);
      expect([403, 404], `${method} ${path}`).toContain(res.status);
    }
    const after = await db.meeting.findUniqueOrThrow({ where: { id: meetingId } });
    expect(after).toMatchObject({ title: 'Road signs', status: 'LIVE', lockedAt: null });
  });

  it('5. a student never gets host rights, whatever they send', async () => {
    const res = await call(student, 'post', `/meetings/${meetingId}/join`, {
      code: joinCode,
      isHost: true,
      role: 'host',
      identity: identityForUser(instructor.userId),
      roomName: 'somewhere-else',
    });
    // Extra fields are either refused or ignored; they never change the ticket.
    const clean = res.status === 200 ? res : await join(student);
    const claims = await new TokenVerifier(
      LIVEKIT.LIVEKIT_API_KEY,
      LIVEKIT.LIVEKIT_API_SECRET,
    ).verify(clean.body.data.connection.token as string);

    expect(claims.sub).toBe(identityForUser(student.userId));
    expect(claims.video).toMatchObject({ room: roomNameForMeeting(meetingId) });
    expect(claims.video?.roomAdmin ?? false).toBe(false);
    expect(claims.video?.roomCreate ?? false).toBe(false);
    expect(claims.video?.canPublishSources ?? []).not.toContain('screen_share');

    for (const path of ['lock', 'mute-all', 'end', 'join-codes']) {
      const refused = await call(student, 'post', `/meetings/${meetingId}/${path}`);
      expect([403, 404], path).toContain(refused.status);
    }
  });

  it('6. an expired or revoked refresh token is refused', async () => {
    await call(student, 'post', '/auth/logout');
    const revoked = await call(null, 'post', '/auth/session/refresh', {
      refreshToken: student.refreshToken,
    });
    expect(revoked.status).toBe(401);

    api.clock.advance(31 * 24 * 3600 * 1000);
    const expired = await call(null, 'post', '/auth/session/refresh', {
      refreshToken: instructor.refreshToken,
    });
    expect(expired.status).toBe(401);
  });

  it('7. using a rotated refresh token again ends the session and is recorded', async () => {
    const rotated = await call(null, 'post', '/auth/session/refresh', {
      refreshToken: student.refreshToken,
    });
    expect(rotated.status).toBe(200);

    const reused = await call(null, 'post', '/auth/session/refresh', {
      refreshToken: student.refreshToken,
    });
    expect(reused.status).toBe(401);
    expect((await call(student, 'get', '/auth/me')).status).toBe(401);
    expect(await db.securityEvent.count({ where: { userId: student.userId } })).toBeGreaterThan(0);
  });

  it('8. a sign-in code works once, and guessing locks it', async () => {
    const phone = (await createUser(db, { name: 'Guess Target' })).phoneE164;
    const asked = await call(null, 'post', '/auth/otp/request', { phone });
    const challengeId = asked.body.data.challengeId as string;
    const right = lastCode(api, phone);
    const wrong = right === '000000' ? '111111' : '000000';
    const device = { platform: 'ANDROID', model: 'Pixel 8', appVersion: '0.1.0+1' };

    for (let i = 0; i < 5; i++) {
      const res = await call(null, 'post', '/auth/otp/verify', {
        challengeId,
        code: wrong,
        device,
      });
      expect(res.status).not.toBe(200);
    }
    const afterLock = await call(null, 'post', '/auth/otp/verify', {
      challengeId,
      code: right,
      device,
    });
    expect(afterLock.status).not.toBe(200);

    api.clock.advance(61_000);
    const again = await call(null, 'post', '/auth/otp/request', { phone });
    const fresh = {
      challengeId: again.body.data.challengeId as string,
      code: lastCode(api, phone),
      device,
    };
    expect((await call(null, 'post', '/auth/otp/verify', fresh)).status).toBe(200);
    expect((await call(null, 'post', '/auth/otp/verify', fresh)).status).not.toBe(200);
  });

  it('9. a code for another class doesn’t open this one', async () => {
    const other = await call(instructor, 'post', '/meetings', {
      groupId,
      title: 'Hazards',
      type: 'INSTANT',
    });
    const res = await join(student, other.body.data.joinCode.code as string);
    expect(res.body.data).toMatchObject({ eligible: false, reason: 'CODE_INVALID' });
    expect(res.body.data.connection ?? null).toBeNull();
  });

  it('10. a forwarded code is no use to someone outside the group', async () => {
    const outsider = (await person('STUDENT', 'Ravi Patel')).signedIn;
    const res = await join(outsider);
    expect(res.body.data.eligible).toBe(false);
    expect(res.body.data.connection ?? null).toBeNull();
  });

  it('11. a revoked session gets no room ticket', async () => {
    await call(admin, 'post', `/admin/sessions/${student.sessionId}/revoke`, { reason: 'Lost' });
    const res = await join(student);
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('connection');
  });

  it('12. a webhook with a bad or missing signature changes nothing and is recorded', async () => {
    const forged = await webhook(joinedEvent(student), { secret: 'x'.repeat(40) });
    const unsigned = await webhook(joinedEvent(student), { sign: false });

    expect([forged.status, unsigned.status]).toEqual([401, 401]);
    expect(await db.attendanceSession.count()).toBe(0);
    expect(await db.securityEvent.count()).toBeGreaterThan(0);
  });

  it('13. a webhook delivered twice, or replayed later, counts once', async () => {
    const event = joinedEvent(student);
    expect((await webhook(event)).status).toBe(200);
    expect((await webhook(event)).status).toBe(200);
    expect(await db.attendanceSession.count()).toBe(1);

    const captured = joinedEvent(student);
    api.clock.advance(6 * 60_000);
    const replayed = await webhook(captured);
    expect(replayed.status).toBe(401);
    expect(await db.attendanceSession.count()).toBe(1);
  });

  it('14. a full class lets no one else in', async () => {
    await db.meeting.update({ where: { id: meetingId }, data: { capacity: 1 } });
    const other = (await person('STUDENT', 'Ben Ward')).signedIn;
    await call(admin, 'post', `/groups/${groupId}/enrollments`, { studentId: other.userId });
    await webhook(joinedEvent(other));

    const res = await join(student);
    expect(res.body.data).toMatchObject({ eligible: false, reason: 'MEETING_FULL' });
  });

  it('15. revoking a device in use cuts it off at once, from the API and from the class', async () => {
    expect((await join(student)).body.data.eligible).toBe(true);
    api.rooms.present.set(identityForUser(student.userId), { micOn: true });
    await webhook(joinedEvent(student));

    await call(admin, 'post', `/admin/sessions/${student.sessionId}/revoke`, { reason: 'Lost' });

    expect((await call(student, 'get', '/users/me')).status).toBe(401);
    expect(
      (await call(null, 'post', '/auth/session/refresh', { refreshToken: student.refreshToken }))
        .status,
    ).toBe(401);
    expect(api.rooms.present.has(identityForUser(student.userId))).toBe(false);
  });
});

/** Every documented route, with harmless ids in place of parameters. */
const routes = Object.entries(generateOpenApiDocument().paths ?? {}).flatMap(([path, item]) =>
  (['get', 'post', 'patch', 'put', 'delete'] as const)
    .filter((method) => item[method])
    .map((method) => ({
      name: `${method.toUpperCase()} ${path}`,
      method,
      path: path
        .replace('{role}', 'ADMIN')
        .replace(/\{\w+\}/g, '01936b2e-0000-7000-8000-00000000dead'),
      open: !item[method]?.security,
    })),
);

describe('every route', () => {
  it('needs a signed-in person, except the ones that start a session', async () => {
    const open = routes.filter((route) => route.open).map((route) => route.name);
    // Adding a public route has to be a decision: it must be added here too.
    expect(open.sort()).toEqual([
      // Only version numbers and store links: an app too old to sign in must still be told.
      'GET /api/v1/app/versions',
      'GET /health',
      'GET /ready',
      'POST /api/v1/auth/otp/request',
      'POST /api/v1/auth/otp/verify',
      'POST /api/v1/auth/session/refresh',
      // The join website signs in with a cookie, not a token (ADR-006). These refuse any other
      // origin; join-website.test.ts covers them.
      'POST /api/v1/auth/web/logout',
      'POST /api/v1/auth/web/refresh',
      'POST /api/v1/auth/web/verify',
    ]);
    for (const route of routes.filter((each) => !each.open)) {
      const res = await request(api.app)[route.method](route.path).send({});
      expect(res.status, route.name).toBe(401);
    }
  });

  it('refuses a token that was made up, altered or signed with another key', async () => {
    const [header, payload, signature] = student.accessToken.split('.') as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as object;
    const asAdmin = Buffer.from(JSON.stringify({ ...claims, sub: admin.userId })).toString(
      'base64url',
    );
    const unsigned = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    for (const token of [
      'nonsense',
      `${header}.${asAdmin}.${signature}`,
      `${unsigned}.${payload}.`,
      `${unsigned}.${asAdmin}.${signature}`,
    ]) {
      expect((await call({ accessToken: token }, 'get', '/auth/me')).status).toBe(401);
    }
  });

  it('under /admin refuses students and instructors', async () => {
    const adminRoutes = routes.filter((route) => route.path.startsWith('/api/v1/admin/'));
    expect(adminRoutes.length).toBeGreaterThan(20);
    for (const who of [student, instructor]) {
      for (const route of adminRoutes) {
        const res = await request(api.app)
          [route.method](route.path)
          .set(...bearer(who.accessToken))
          .send({});
        expect(res.status, route.name).toBe(403);
      }
    }
  });

  it('refuses someone waiting for approval, except their own sign-up', async () => {
    const user = await createUser(db, { status: 'PENDING_APPROVAL', name: 'New Person' });
    const pending = await signIn(api, user.phoneE164);
    const theirs = new Set([
      'GET /api/v1/auth/me',
      // Withdrawing: deletes their own account and details.
      'DELETE /api/v1/auth/me',
      'GET /api/v1/auth/registration-status',
      'PATCH /api/v1/auth/registration',
      'POST /api/v1/auth/logout',
      // Their phone can be registered, so the "you're approved" push can arrive.
      'POST /api/v1/notifications/push-tokens',
      'POST /api/v1/notifications/push-tokens/unregister',
      // Their own photo, so the school sees it with the registration.
      'POST /api/v1/users/me/photo/upload-url',
      'PUT /api/v1/users/me/photo',
      'DELETE /api/v1/users/me/photo',
    ]);
    for (const route of routes.filter((each) => !each.open && !theirs.has(each.name))) {
      const res = await request(api.app)
        [route.method](route.path)
        .set(...bearer(pending.accessToken))
        .send({});
      expect(res.status, route.name).toBe(403);
    }
  });
});

describe('logs', () => {
  it('hold no phone numbers, codes, tokens or names from a whole class', async () => {
    const lines: string[] = [];
    const logger = createLogger(
      { LOG_LEVEL: 'trace', LOG_PRETTY: false, SERVICE_NAME: 'test', NODE_ENV: 'test' },
      {
        destination: new Writable({
          write(chunk: Buffer, _encoding, done) {
            lines.push(chunk.toString());
            done();
          },
        }),
      },
    );
    api = buildApi(db, {
      env: { ...testApiEnv, ...LIVEKIT, ACCESS_TOKEN_TTL_SECONDS: 24 * 3600 },
      logger,
    });
    const phone = (await createUser(db, { name: 'Zebedee Quill' })).phoneE164;
    const zeb = await signIn(api, phone);
    const otp = lastCode(api, phone);
    await call(admin, 'post', `/groups/${groupId}/enrollments`, { studentId: zeb.userId });
    const joined = await join(zeb);
    const ticket = joined.body.data.connection.token as string;
    await join(zeb, 'WRNG-CDE1');
    await call(null, 'post', '/auth/session/refresh', { refreshToken: zeb.refreshToken });
    await call(null, 'post', '/auth/session/refresh', { refreshToken: zeb.refreshToken });
    await call(admin, 'get', `/admin/users?search=${encodeURIComponent(phone)}`);

    const output = lines.join('');
    expect(lines.length).toBeGreaterThan(5);
    for (const secret of [
      phone,
      phone.slice(1),
      `"${otp}"`,
      ` ${otp} `,
      joinCode,
      'WRNG-CDE1',
      zeb.accessToken,
      zeb.refreshToken,
      ticket,
      'Zebedee',
      LIVEKIT.LIVEKIT_API_SECRET,
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});
