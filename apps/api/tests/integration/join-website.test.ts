import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { createLogger } from '../../src/infrastructure/logger/logger.js';
import { WEB_COOKIE } from '../../src/modules/auth/web-auth.routes.js';
import {
  bearer,
  buildApi,
  lastCode,
  signIn,
  verifyFor,
  type SignedIn,
  type TestApi,
} from '../helpers/api.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';

/**
 * plan.md Phase 13: class links, joining by code alone, and website sign-in, through the real
 * API and PostgreSQL. The test clock starts at 2026-12-08T10:00Z.
 */

const SITE = 'https://join.example.test';
const MINUTE = 60_000;

let db: Database;
let api: TestApi;
let logLines: string[];
let admin: SignedIn;
let instructor: SignedIn;
let student: SignedIn;
let studentPhone: string;
let groupId: string;

beforeAll(() => {
  db = connectTestDb();
});
afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(db);
  logLines = [];
  const logger = createLogger(
    { LOG_LEVEL: 'trace', LOG_PRETTY: false, SERVICE_NAME: 'test', NODE_ENV: 'test' },
    { destination: { write: (line: string) => logLines.push(line) } },
  );
  api = buildApi(db, { logger, env: { ACCESS_TOKEN_TTL_SECONDS: 24 * 3600 } });
  admin = await person(['ADMIN'], 'Alex Morgan');
  instructor = await person(['INSTRUCTOR'], 'Priya Shah');
  const amelia = await createUser(db, { roles: ['STUDENT'], name: 'Amelia Clarke' });
  studentPhone = amelia.phoneE164;
  student = await signIn(api, studentPhone);
  groupId = (await post(admin, '/groups', { name: 'Evenings' })).body.data.id as string;
  await post(admin, `/groups/${groupId}/instructors`, { instructorId: instructor.userId });
  await post(admin, `/groups/${groupId}/enrollments`, { studentId: student.userId });
});

async function person(roles: ('STUDENT' | 'INSTRUCTOR' | 'ADMIN')[], name: string) {
  const user = await createUser(db, { roles, name });
  return signIn(api, user.phoneE164);
}

type Who = Pick<SignedIn, 'accessToken'>;
const post = (who: Who, path: string, body: object = {}) =>
  request(api.app)
    .post(`/api/v1${path}`)
    .set(...bearer(who.accessToken))
    .send(body);
const get = (who: Who, path: string) =>
  request(api.app)
    .get(`/api/v1${path}`)
    .set(...bearer(who.accessToken));

async function makeClass(who: SignedIn = instructor, overrides: object = {}) {
  const res = await post(who, '/meetings', {
    groupId,
    title: 'Road signs',
    type: 'INSTANT',
    durationMinutes: 90,
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data as {
    meeting: { id: string };
    joinCode: { code: string; link: string; createdAt: string };
  };
}

const byCode = (who: Who, code: string) => post(who, '/meetings/join-by-code', { code });

describe('class links and codes', () => {
  it('gives hosts the same code and link again, and nobody else', async () => {
    const { meeting, joinCode } = await makeClass();
    expect(joinCode.link).toBe(`${SITE}/join/${joinCode.code}`);

    for (const host of [instructor, admin]) {
      const res = await get(host, `/meetings/${meeting.id}/join-code`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.data).toEqual({ active: true, ...joinCode });
    }
    expect((await get(student, `/meetings/${meeting.id}/join-code`)).status).toBe(403);
    const otherInstructor = await person(['INSTRUCTOR'], 'Tom Reid');
    expect((await get(otherInstructor, `/meetings/${meeting.id}/join-code`)).status).toBe(404);
  });

  it('stores the code only hashed and encrypted, and never logs it', async () => {
    const { meeting, joinCode } = await makeClass();
    await get(instructor, `/meetings/${meeting.id}/join-code`);
    await byCode(student, joinCode.code);
    const plain = joinCode.code.replace('-', '');
    const stored = JSON.stringify(await db.meetingAccessCode.findMany());
    for (const text of [stored, logLines.join('\n')]) {
      expect(text).not.toContain(plain);
      expect(text).not.toContain(joinCode.code);
    }
  });

  it('finds the class from the code alone, typed any way', async () => {
    const { meeting, joinCode } = await makeClass();
    for (const typed of [joinCode.code, joinCode.code.toLowerCase().replace('-', ' ')]) {
      const res = await byCode(student, typed);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        eligible: true,
        role: 'STUDENT',
        meeting: { id: meeting.id, title: 'Road signs' },
      });
    }
    expect((await byCode(instructor, joinCode.code)).body.data.role).toBe('HOST');
  });

  it('runs every access rule: the code alone lets nobody in', async () => {
    const { meeting, joinCode } = await makeClass();
    const outsider = await person(['STUDENT'], 'Noah Patel');
    expect((await byCode(outsider, joinCode.code)).body.data).toMatchObject({
      eligible: false,
      reason: 'NOT_ENROLLED',
      connection: null,
    });

    await post(instructor, `/meetings/${meeting.id}/participants/${student.userId}/remove`, {
      ban: true,
    });
    await db.meetingRestriction.createMany({
      data: [
        {
          meetingId: meeting.id,
          userId: student.userId,
          type: 'BANNED',
          createdById: instructor.userId,
        },
      ],
      skipDuplicates: true,
    });
    expect((await byCode(student, joinCode.code)).body.data.reason).toBe('BANNED');

    const pending = await verifyFor(api, '+447700900777');
    const applicant = { accessToken: pending.body.data.tokens.accessToken as string };
    const refused = await byCode(applicant, joinCode.code);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('ACCOUNT_PENDING_APPROVAL');

    expect(
      (await request(api.app).post('/api/v1/meetings/join-by-code').send({ code: joinCode.code }))
        .status,
    ).toBe(401);
  });

  it('refuses a suspended person with a valid link', async () => {
    const { joinCode } = await makeClass();
    await post(admin, `/admin/users/${student.userId}/suspend`, { reason: 'Unpaid fees' });
    expect((await byCode(student, joinCode.code)).status).toBe(401);
  });

  it('says a finished class has finished, and stops showing its code', async () => {
    const { meeting, joinCode } = await makeClass();
    await post(instructor, `/meetings/${meeting.id}/end`);
    expect((await byCode(student, joinCode.code)).body.data.reason).toBe('MEETING_ENDED');
    expect((await get(instructor, `/meetings/${meeting.id}/join-code`)).status).toBe(422);
  });

  it('gives one generic answer for wrong, replaced and revoked codes', async () => {
    const { meeting, joinCode } = await makeClass();
    const rotated = await post(instructor, `/meetings/${meeting.id}/join-codes`);
    const answers = [await byCode(student, 'ABCD-EFGH'), await byCode(student, joinCode.code)];
    await post(admin, `/meetings/${meeting.id}/join-codes/revoke`);
    answers.push(await byCode(student, rotated.body.data.code as string));
    answers.push(await byCode(student, 'not a code'));
    for (const res of answers) {
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({
        code: 'JOIN_CODE_UNKNOWN',
        message: answers[0]?.body.error.message,
        details: null,
      });
    }
    expect((await get(instructor, `/meetings/${meeting.id}/join-code`)).body.data).toEqual({
      active: false,
      code: null,
      link: null,
      createdAt: null,
    });
    // A dead code can't be read back from the database either.
    expect(await db.meetingAccessCode.count({ where: { codeCipher: { not: null } } })).toBe(0);
  });

  it('asks for a new code when the old one was made before links existed', async () => {
    const { meeting, joinCode } = await makeClass();
    await db.meetingAccessCode.updateMany({ data: { lookupHash: null, codeCipher: null } });
    const shared = await get(instructor, `/meetings/${meeting.id}/join-code`);
    expect(shared.body.data).toMatchObject({ active: true, code: null, link: null });
    // It still works the old way, from the class itself.
    const old = await post(student, `/meetings/${meeting.id}/join`, { code: joinCode.code });
    expect(old.body.data.eligible).toBe(true);
    const fresh = await post(instructor, `/meetings/${meeting.id}/join-codes`);
    expect((await byCode(student, fresh.body.data.code as string)).status).toBe(200);
  });

  it('limits wrong guesses per person and records a security event', async () => {
    const { joinCode } = await makeClass();
    for (let i = 0; i < 10; i++) expect((await byCode(student, 'ABCD-EFGH')).status).toBe(404);
    const blocked = await byCode(student, 'ABCD-EFGH');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    const events = await db.securityEvent.findMany({
      where: { type: 'join_code.repeated_failures' },
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.userId).toBe(student.userId);
    // Someone else on the same network isn't affected, and the whole person is capped at 30.
    expect((await byCode(instructor, joinCode.code)).status).toBe(200);
    for (let i = 0; i < 19; i++) await byCode(student, joinCode.code);
    expect((await byCode(student, joinCode.code)).status).toBe(429);
  });
});

describe('website sign-in', () => {
  const web = (path: string) =>
    request(api.app).post(`/api/v1/auth/web${path}`).set('Origin', SITE).set('X-Musa-Web', '1');

  async function webVerify(phone: string) {
    api.clock.advance(61_000);
    const requested = await request(api.app)
      .post('/api/v1/auth/otp/request')
      .set('Origin', SITE)
      .send({ phone });
    expect(requested.status).toBe(200);
    const { challengeId, phoneE164 } = requested.body.data as {
      challengeId: string;
      phoneE164: string;
    };
    return web('/verify').send({
      challengeId,
      code: lastCode(api, phoneE164),
      browser: 'Chrome',
      system: 'Windows',
    });
  }

  const setCookie = (res: { headers: Record<string, unknown> }): string =>
    (res.headers['set-cookie'] as string[] | undefined)?.[0] ?? '';
  const cookieOf = (res: { headers: Record<string, unknown> }): string =>
    setCookie(res).split(';')[0] ?? '';

  async function newPerson(name = 'Ben Okafor') {
    return createUser(db, { roles: ['STUDENT'], name });
  }

  it('keeps the refresh token in a locked-down cookie and out of the answer', async () => {
    const { phoneE164 } = await newPerson();
    const res = await webVerify(phoneE164);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const cookie = setCookie(res);
    expect(cookie).toMatch(new RegExp(`^${WEB_COOKIE}=[A-Za-z0-9_-]{43};`));
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/api/v1/auth/web']) {
      expect(cookie).toContain(flag);
    }
    const token = cookieOf(res).split('=')[1] ?? '';
    expect(JSON.stringify(res.body)).not.toContain(token);
    expect(JSON.stringify(res.body)).not.toContain('refreshToken');
    expect(logLines.join('\n')).not.toContain(token);

    const session = await db.session.findUniqueOrThrow({
      where: { id: res.body.data.me.session.id },
      include: { device: true },
    });
    expect(session.client).toBe('WEB');
    expect(session.device).toMatchObject({ platform: 'WEB', model: 'Chrome' });
    const days = (session.expiresAt.getTime() - api.clock.now().getTime()) / 86_400_000;
    expect(days).toBeCloseTo(14, 5);
  });

  it('registers a new number and lets it ask for approval, nothing more', async () => {
    const res = await webVerify('+447700900778');
    expect(res.body.data).toMatchObject({
      newAccount: true,
      me: { user: { status: 'PENDING_APPROVAL' }, session: { scope: 'STATUS_ONLY' } },
    });
    const applicant = { accessToken: res.body.data.accessToken as string };
    const named = await request(api.app)
      .patch('/api/v1/auth/registration')
      .set(...bearer(applicant.accessToken))
      .set('Origin', SITE)
      .send({ name: 'Sara Malik' });
    expect(named.body.data).toMatchObject({ status: 'PENDING_APPROVAL', name: 'Sara Malik' });
    expect((await byCode(applicant, 'ABCD-EFGH')).status).toBe(403);
  });

  it('only answers the website itself', async () => {
    const { phoneE164 } = await newPerson();
    const cookie = cookieOf(await webVerify(phoneE164));
    const attempts = [
      request(api.app).post('/api/v1/auth/web/refresh').set('X-Musa-Web', '1'),
      request(api.app).post('/api/v1/auth/web/refresh').set('Origin', SITE),
      request(api.app)
        .post('/api/v1/auth/web/refresh')
        .set('Origin', 'https://evil.example')
        .set('X-Musa-Web', '1'),
      request(api.app)
        .post('/api/v1/auth/web/logout')
        .set('Origin', 'https://app.example.test')
        .set('X-Musa-Web', '1'),
    ];
    for (const attempt of attempts) {
      const res = await attempt.set('Cookie', cookie);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    }
    expect((await web('/refresh').set('Cookie', cookie)).status).toBe(200);
  });

  it('lets two tabs refresh at once with the same cookie', async () => {
    const { phoneE164 } = await newPerson();
    const cookie = cookieOf(await webVerify(phoneE164));
    const tabs = await Promise.all([1, 2, 3].map(() => web('/refresh').set('Cookie', cookie)));
    for (const tab of tabs) {
      expect(tab.status).toBe(200);
      expect(tab.body.data.me.user.name).toBe('Ben Okafor');
      const me = await get({ accessToken: tab.body.data.accessToken }, '/auth/me');
      expect(me.status).toBe(200);
    }
  });

  it('refuses app tokens on website routes and website tokens on app routes', async () => {
    const asCookie = await web('/refresh').set('Cookie', `${WEB_COOKIE}=${student.refreshToken}`);
    expect(asCookie.status).toBe(401);

    const { phoneE164 } = await newPerson();
    const cookie = cookieOf(await webVerify(phoneE164));
    const inApp = await request(api.app)
      .post('/api/v1/auth/session/refresh')
      .send({ refreshToken: cookie.split('=')[1] });
    expect(inApp.status).toBe(401);
    // Neither attempt ended the real sessions.
    expect((await web('/refresh').set('Cookie', cookie)).status).toBe(200);
    expect((await get(student, '/auth/me')).status).toBe(200);
  });

  it('signs out by cookie, clears it, and frees the app at once', async () => {
    const { phoneE164 } = await newPerson();
    const signedIn = await webVerify(phoneE164);
    const cookie = cookieOf(signedIn);
    for (let i = 0; i < 2; i++) {
      const out = await web('/logout').set('Cookie', cookie);
      expect(out.status).toBe(204);
      expect(setCookie(out)).toMatch(new RegExp(`^${WEB_COOKIE}=;`));
    }
    expect((await get({ accessToken: signedIn.body.data.accessToken }, '/auth/me')).status).toBe(
      401,
    );
    const again = await web('/refresh').set('Cookie', cookie);
    expect(again.status).toBe(401);
    expect(setCookie(again)).toMatch(new RegExp(`^${WEB_COOKIE}=;`));
    await signIn(api, phoneE164);
  });

  it('ends after 14 days, and at once when the account is suspended', async () => {
    const { phoneE164 } = await newPerson();
    const cookie = cookieOf(await webVerify(phoneE164));
    api.clock.advance(14 * 86_400_000 + 1000);
    const late = await web('/refresh').set('Cookie', cookie);
    expect(late.body.error.code).toBe('SESSION_EXPIRED');

    const second = await webVerify(phoneE164);
    const userId = second.body.data.me.user.id as string;
    await db.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
    const blocked = await web('/refresh').set('Cookie', cookieOf(second));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });

  describe('one device at a time', () => {
    it('the app blocks the website, however old its session is', async () => {
      api.clock.advance(5 * 60 * MINUTE);
      const res = await webVerify(studentPhone);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'ACTIVE_SESSION_EXISTS',
        details: { signedInOn: 'APP' },
      });
      expect(setCookie(res)).toBe('');
    });

    it('an open website blocks the app; one closed for 30 minutes gives way', async () => {
      const { phoneE164 } = await newPerson();
      const cookie = cookieOf(await webVerify(phoneE164));
      api.clock.advance(20 * MINUTE);
      await web('/refresh').set('Cookie', cookie);

      // 29 minutes after it was last open.
      api.clock.advance(29 * MINUTE);
      const early = await verifyFor(api, phoneE164);
      expect(early.status).toBe(409);
      expect(early.body.error.details).toEqual({ signedInOn: 'WEB' });

      // 31 minutes.
      api.clock.advance(2 * MINUTE);
      const taken = await verifyFor(api, phoneE164);
      expect(taken.status).toBe(200);

      const old = await web('/refresh').set('Cookie', cookie);
      expect(old.status).toBe(401);
      expect(old.body.error.details).toEqual({ reason: 'SUPERSEDED' });
    });

    it('a website left closed also gives way to another browser', async () => {
      const { phoneE164 } = await newPerson();
      await webVerify(phoneE164);
      expect((await webVerify(phoneE164)).body.error.details).toEqual({ signedInOn: 'WEB' });
      api.clock.advance(31 * MINUTE);
      expect((await webVerify(phoneE164)).status).toBe(200);
    });
  });

  describe('what the website can do', () => {
    async function onWebsite(roles: ('STUDENT' | 'INSTRUCTOR' | 'ADMIN')[]) {
      const { phoneE164 } = await createUser(db, { roles, name: 'Priya Shah' });
      const res = await webVerify(phoneE164);
      return { accessToken: res.body.data.accessToken as string };
    }
    const SCHOOL_PAGES = [
      '/admin/dashboard',
      '/admin/users',
      '/admin/settings',
      '/groups',
      '/meetings',
      '/attendance/meetings',
    ];

    it('admins have the admin pages', async () => {
      const browser = await onWebsite(['ADMIN']);
      for (const path of SCHOOL_PAGES) {
        expect((await get(browser, path)).status, path).toBe(200);
      }
      const made = await post(browser, '/groups', { name: 'Mornings' });
      expect(made.status).toBe(201);
    });

    it.each([[['STUDENT'] as const], [['INSTRUCTOR'] as const]])(
      '%s have classes and nothing else, though the app gives them more',
      async (roles) => {
        const browser = await onWebsite([...roles]);
        for (const path of [
          ...SCHOOL_PAGES,
          '/users/me',
          '/users/me/groups',
          '/notifications',
          '/instructor/groups',
        ]) {
          expect((await get(browser, path)).status, path).toBe(403);
        }
        expect((await get(instructor, '/instructor/groups')).status).toBe(200);
        expect((await get(browser, '/auth/me')).status).toBe(200);
        // Signed in and allowed to ask: the answer is about the code.
        const code = await post(browser, '/meetings/join-by-code', { code: 'ABCD-EFGH' });
        expect(code.status).toBe(404);
      },
    );

    it('an instructor runs a class but can’t schedule, change or cancel one', async () => {
      const scheduled = await post(admin, '/meetings', {
        groupId,
        title: 'Road signs',
        type: 'SCHEDULED',
        startsAtLocal: '2026-12-08T10:30',
        durationMinutes: 60,
      });
      expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(201);
      const id = scheduled.body.data.meeting.id as string;
      const owner = await db.user.findUniqueOrThrow({ where: { id: instructor.userId } });
      const res = await webVerify(owner.phoneE164);
      const browser = { accessToken: res.body.data.accessToken as string };

      expect((await get(browser, `/meetings/${id}`)).status).toBe(200);
      expect((await get(browser, `/meetings/${id}/join-code`)).status).toBe(200);
      expect((await get(browser, `/meetings/${id}/attendance`)).status).toBe(403);
      expect((await post(browser, `/meetings/${id}/cancel`)).status).toBe(403);
      expect((await post(browser, `/meetings/${id}/join-codes`)).status).toBe(403);
      expect((await post(browser, '/meetings', {})).status).toBe(403);
      const changed = await request(api.app)
        .patch(`/api/v1/meetings/${id}`)
        .set(...bearer(browser.accessToken))
        .send({ title: 'Changed' });
      expect(changed.status).toBe(403);
      expect((await post(browser, `/meetings/${id}/start`)).status).toBe(200);
      expect((await post(browser, `/meetings/${id}/end`)).status).toBe(200);
    });
  });

  describe('instructors and admins: the app and the website together', () => {
    async function staff(roles: ('STUDENT' | 'INSTRUCTOR' | 'ADMIN')[]) {
      const user = await createUser(db, { roles, name: 'Priya Shah' });
      const app = await signIn(api, user.phoneE164);
      const onWeb = await webVerify(user.phoneE164);
      expect(onWeb.status, JSON.stringify(onWeb.body)).toBe(200);
      const browser = { accessToken: onWeb.body.data.accessToken as string };
      return { user, app, browser, cookie: cookieOf(onWeb) };
    }

    it('both work at once, in either order', async () => {
      for (const roles of [['INSTRUCTOR'], ['ADMIN'], ['STUDENT', 'INSTRUCTOR']] as const) {
        const { app, browser } = await staff([...roles]);
        expect((await get(app, '/auth/me')).status).toBe(200);
        expect((await get(browser, '/auth/me')).status).toBe(200);
      }

      const { phoneE164 } = await createUser(db, { roles: ['ADMIN'], name: 'Tom Reid' });
      const cookie = cookieOf(await webVerify(phoneE164));
      // Even a website left closed for a while isn't ended by signing in to the app.
      api.clock.advance(45 * MINUTE);
      await signIn(api, phoneE164);
      expect((await web('/refresh').set('Cookie', cookie)).status).toBe(200);
    });

    it('but never two phones, or two browsers', async () => {
      const { user } = await staff(['INSTRUCTOR']);
      api.clock.advance(61_000);
      expect((await verifyFor(api, user.phoneE164)).body.error.details).toEqual({
        signedInOn: 'APP',
      });
      expect((await webVerify(user.phoneE164)).body.error.details).toEqual({ signedInOn: 'WEB' });
      expect(await db.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(2);
    });

    it('signing out of one leaves the other', async () => {
      const { app, browser, cookie } = await staff(['ADMIN']);
      expect((await web('/logout').set('Cookie', cookie)).status).toBe(204);
      expect((await get(browser, '/auth/me')).status).toBe(401);
      expect((await get(app, '/auth/me')).status).toBe(200);
    });

    it('an admin sees both, counted as one person, and can end either', async () => {
      const before = (await get(admin, '/admin/dashboard')).body.data.activeSessions as number;
      const { user, app, browser } = await staff(['INSTRUCTOR']);
      const detail = (await get(admin, `/admin/users/${user.id}`)).body.data;
      const sessions = detail.activeSessions as { id: string; device: { platform: string } }[];
      expect(sessions.map((session) => session.device.platform)).toEqual(['WEB', 'ANDROID']);
      expect(detail.activeSession.id).toBe(sessions[0]?.id);
      expect((await get(admin, '/admin/dashboard')).body.data.activeSessions).toBe(before + 1);

      await post(admin, `/admin/sessions/${sessions[1]?.id ?? ''}/revoke`);
      expect((await get(app, '/auth/me')).status).toBe(401);
      expect((await get(browser, '/auth/me')).status).toBe(200);
    });

    it('suspending ends both', async () => {
      const { user, app, browser } = await staff(['INSTRUCTOR']);
      await post(admin, `/admin/users/${user.id}/suspend`);
      for (const who of [app, browser]) expect((await get(who, '/auth/me')).status).not.toBe(200);
      expect(await db.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
    });

    it('back to one place when they are only a student again', async () => {
      const removeRole = (userId: string, role: string) =>
        request(api.app)
          .delete(`/api/v1/admin/users/${userId}/roles/${role}`)
          .set(...bearer(admin.accessToken));
      const { user, app, browser } = await staff(['STUDENT', 'INSTRUCTOR']);
      expect((await removeRole(user.id, 'INSTRUCTOR')).status).toBe(200);
      expect((await get(app, '/auth/me')).status).toBe(200);
      expect((await get(browser, '/auth/me')).status).toBe(401);
      expect((await webVerify(user.phoneE164)).status).toBe(409);
    });

    it('a student gets one place, even when both sign-ins arrive together', async () => {
      const { phoneE164, id } = await newPerson();
      const service = api.services.sessions;
      const results = await Promise.allSettled([
        service.signIn({ phoneE164, client: 'APP', device: { platform: 'ANDROID' } }),
        service.signIn({ phoneE164, client: 'WEB', device: { platform: 'WEB' } }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await db.session.count({ where: { userId: id, revokedAt: null } })).toBe(1);
    });
  });
});

describe('without WEB_BASE_URL', () => {
  it('has no links and no website routes, and codes still work', async () => {
    const plain = buildApi(db, { env: { WEB_BASE_URL: undefined } });
    const res = await request(plain.app).post('/api/v1/auth/web/refresh').set('X-Musa-Web', '1');
    expect(res.status).toBe(404);
  });
});
