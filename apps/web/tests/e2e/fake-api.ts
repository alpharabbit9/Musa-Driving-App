import { createHmac, randomUUID } from 'node:crypto';
import type { BrowserContext, Route } from '@playwright/test';
import type { JoinEligibility, Me, MeetingDetail, OtpChallenge, Schemas } from '@/lib/api';

/**
 * Stands in for the API, for one browser. Holds just enough state for the pages, and gives out
 * real tickets for the local LiveKit server, so the class room in these tests is a real one. The
 * API's own rules are tested in apps/api.
 */
const LIVEKIT = {
  http: 'http://localhost:7880',
  url: 'ws://localhost:7880',
  key: 'devkey',
  // The local development server's placeholder (infra/docker/livekit/livekit.yaml).
  secret: 'musa_local_only_livekit_secret_0123456789',
};

export const CODE = 'ABCD-EFGH';
export const OTP = '123456';

interface Refusal {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

interface RoomParticipant {
  identity: string;
  attributes?: Record<string, string>;
  tracks?: { sid: string; source?: string; muted?: boolean }[];
}

/** One class, shared by everyone in it. */
export class FakeClass {
  readonly room = `test-${randomUUID()}`;
  readonly id = randomUUID();
  status: MeetingDetail['status'] = 'LIVE';
  locked = false;
  studentsMayUseCamera = true;

  /** What the API's host controls do, through LiveKit's server API. */
  async act(method: string, body: Record<string, unknown> = {}): Promise<unknown> {
    const token = jwt({ video: { roomAdmin: true, roomCreate: true, room: this.room } });
    const response = await fetch(`${LIVEKIT.http}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ room: this.room, ...body }),
    });
    if (!response.ok) throw new Error(`${method}: ${response.status} ${await response.text()}`);
    return response.json();
  }

  async muteStudents(): Promise<number> {
    const { participants } = (await this.act('ListParticipants')) as {
      participants: RoomParticipant[];
    };
    let muted = 0;
    for (const each of participants) {
      if (each.attributes?.['role'] === 'host') continue;
      const mic = each.tracks?.find((track) => track.source === 'MICROPHONE' && !track.muted);
      if (!mic) continue;
      await this.act('MutePublishedTrack', {
        identity: each.identity,
        track_sid: mic.sid,
        muted: true,
      });
      muted++;
    }
    return muted;
  }
}

export class FakeApi {
  readonly userId = randomUUID();
  signedIn = false;
  name: string | null = 'Oliver Bennett';
  status: Me['user']['status'] = 'ACTIVE';
  host = false;
  admin = false;
  /** Who is waiting for approval, for the admin pages. */
  waiting = [person('Jack Thompson', '+447700900201'), person('Emily Davies', '+447700900202')];
  scope: Me['session']['scope'] = 'FULL';
  /** Set to refuse: by path, after `/api/v1`. */
  refuse: Record<string, Refusal | 'offline' | undefined> = {};
  /** Set to say no to the code, as the API does, in a normal answer. */
  notEligible: { reason: JoinEligibility['reason']; message: string } | null = null;
  readonly calls: string[] = [];

  constructor(readonly group = new FakeClass()) {}

  async install(context: BrowserContext): Promise<void> {
    await context.route('**/api/v1/**', (route) => this.answer(route));
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    this.calls.push(`${request.method()} ${path}`);
    const refused = this.refuse[path];
    if (refused === 'offline') return route.abort();
    const body = (request.postDataJSON() ?? {}) as Record<string, string>;
    const data = refused ?? (await this.handle(path, body));
    if (data === undefined) return route.fulfill({ status: 204 });
    if (isRefusal(data)) return route.fulfill({ status: data.status, json: { error: data } });
    return route.fulfill({ json: { data, meta: { requestId: 'test' } } });
  }

  private async handle(path: string, body: Record<string, string>): Promise<unknown> {
    const { group } = this;
    switch (path) {
      case '/auth/otp/request':
        return {
          challengeId: randomUUID(),
          phoneE164: body['phone'] ?? '',
          codeLength: 6,
          expiresAt: inMinutes(5),
          resendAfterSeconds: 60,
        } satisfies OtpChallenge;
      case '/auth/web/verify':
        if (body['code'] !== OTP) {
          return refusal(400, 'OTP_INVALID', 'Wrong code.', { attemptsRemaining: 4 });
        }
        this.signedIn = true;
        return { newAccount: false, ...this.session() };
      case '/auth/web/refresh':
        return this.signedIn
          ? this.session()
          : refusal(401, 'UNAUTHENTICATED', 'You need to sign in.');
      case '/auth/web/logout':
        this.signedIn = false;
        return undefined;
      case '/auth/registration':
        this.name = body['name'] ?? null;
        return this.registration();
      case '/auth/registration-status':
        return this.registration();
      case '/meetings/join-by-code':
        return body['code'] === CODE
          ? this.eligibility()
          : refusal(404, 'JOIN_CODE_UNKNOWN', 'This code doesn’t match a class. Check it.');
    }
    switch (path.replace(`/meetings/${group.id}`, '')) {
      case '':
        return this.meeting();
      case '/join':
        return this.eligibility();
      case '/start':
        group.status = 'LIVE';
        return this.meeting();
      case '/end':
        group.status = 'ENDED';
        await group.act('DeleteRoom');
        return this.meeting();
      case '/join-code':
        return {
          active: true,
          code: CODE,
          link: `https://join.example.test/join/${CODE}`,
          createdAt: inMinutes(-5),
        };
      case '/lock':
      case '/unlock':
        group.locked = path.endsWith('/lock');
        return this.meeting();
      case '/mute-all':
        return { muted: await group.muteStudents() };
    }
    if (path.startsWith('/admin/') || path === '/meetings') return this.adminPages(path);
    const act = /\/participants\/([^/]+)\/(mute|remove)$/.exec(path);
    if (act?.[2] === 'mute') return { muted: await group.muteStudents() };
    if (act?.[1]) {
      await group.act('RemoveParticipant', { identity: `user:${act[1]}` });
      return {};
    }
    throw new Error(`The fake API has no ${path}`);
  }

  private adminPages(path: string): unknown {
    if (!this.admin) return refusal(403, 'FORBIDDEN', 'Only admins can do this.');
    switch (path) {
      case '/meetings':
        return [];
      case '/admin/dashboard':
        return {
          pendingRegistrations: this.waiting.length,
          usersByStatus: {
            PENDING_APPROVAL: this.waiting.length,
            ACTIVE: 9,
            REJECTED: 0,
            SUSPENDED: 0,
            DEACTIVATED: 0,
          },
          activeUsersByRole: { ADMIN: 1, INSTRUCTOR: 2, STUDENT: 6 },
          activeSessions: 1,
        } satisfies Schemas['AdminDashboard'];
      case '/admin/registrations':
      case '/admin/users':
        return this.waiting;
    }
    const id = /^\/admin\/registrations\/([^/]+)\/approve$/.exec(path)?.[1];
    const user = this.waiting.find((each) => each.id === id);
    if (!user) throw new Error(`The fake API has no ${path}`);
    this.waiting = this.waiting.filter((each) => each !== user);
    return { changed: true, user: { ...user, status: 'ACTIVE' } };
  }

  private session() {
    return { accessToken: 'test', accessTokenExpiresAt: inMinutes(15), me: this.me() };
  }

  private me(): Me {
    return {
      user: {
        id: this.userId,
        name: this.name,
        phoneE164: '+447700900123',
        status: this.status,
        roles: [this.admin ? 'ADMIN' : this.host ? 'INSTRUCTOR' : 'STUDENT'],
        createdAt: inMinutes(-60),
      },
      session: { id: randomUUID(), scope: this.scope, expiresAt: inMinutes(60) },
    };
  }

  private registration() {
    return { status: this.status, name: this.name, submittedAt: inMinutes(-5), reason: null };
  }

  private eligibility(): JoinEligibility {
    const { group } = this;
    const { id, title, status, startsAt, endsAt } = this.meeting();
    const camera = this.host || group.studentsMayUseCamera;
    return {
      eligible: !this.notEligible,
      reason: this.notEligible?.reason ?? null,
      message: this.notEligible?.message ?? 'You can join.',
      role: this.host ? 'HOST' : 'STUDENT',
      opensAt: inMinutes(-10),
      meeting: { id, title, status, startsAt, endsAt },
      capabilities: { mic: true, camera, screenShare: true },
      connection:
        this.notEligible || status !== 'LIVE'
          ? null
          : {
              url: LIVEKIT.url,
              room: group.room,
              identity: `user:${this.userId}`,
              expiresAt: inMinutes(5),
              token: this.ticket(camera),
            },
    } as JoinEligibility;
  }

  private ticket(camera: boolean): string {
    return jwt({
      sub: `user:${this.userId}`,
      name: this.name,
      attributes: { role: this.host ? 'host' : 'student' },
      video: {
        roomJoin: true,
        room: this.group.room,
        canSubscribe: true,
        canPublishData: true,
        canPublishSources: [
          'microphone',
          ...(camera ? ['camera'] : []),
          'screen_share',
          'screen_share_audio',
        ],
      },
    });
  }

  private meeting(): MeetingDetail {
    const { group, host } = this;
    return {
      id: group.id,
      title: 'Road signs and markings',
      type: 'SCHEDULED',
      status: group.status,
      startsAt: inMinutes(-5),
      endsAt: inMinutes(55),
      group: { id: randomUUID(), name: 'Weekday Evenings – Group A' },
      host: { id: randomUUID(), name: 'Daniel Hughes' },
      description: null,
      locked: group.locked,
      settings: {
        capacity: null,
        effectiveCapacity: 100,
        allowStudentMic: true,
        allowStudentCamera: group.studentsMayUseCamera,
        allowStudentScreenShare: true,
      },
      viewer: {
        canManage: host,
        canRotateJoinCode: host,
        canRevokeJoinCode: false,
        joinsAsHost: host,
      },
      features: { videoEnabled: true },
    } as MeetingDetail;
  }
}

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

function person(name: string, phoneE164: string): Schemas['AdminUser'] {
  const at = inMinutes(-60);
  return {
    id: randomUUID(),
    name,
    phoneE164,
    status: 'PENDING_APPROVAL',
    statusReason: null,
    roles: ['STUDENT'],
    signedIn: false,
    createdAt: at,
    statusChangedAt: at,
  } as Schemas['AdminUser'];
}

function refusal(status: number, code: string, message: string, details?: unknown): Refusal {
  return { status, code, message, details };
}

function isRefusal(value: unknown): value is Refusal {
  return typeof value === 'object' && value !== null && 'code' in value && 'message' in value;
}

/** A LiveKit access token (HS256). */
function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    iss: LIVEKIT.key,
    nbf: now - 10,
    exp: now + 600,
    ...claims,
  })}`;
  return `${unsigned}.${createHmac('sha256', LIVEKIT.secret).update(unsigned).digest('base64url')}`;
}
