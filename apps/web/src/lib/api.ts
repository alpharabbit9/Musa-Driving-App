import { describeBrowser } from './browser';
import type { components } from './contract';

/** Types come from the API contract (packages/api-contract); `pnpm generate` refreshes them. */
export type Schemas = components['schemas'];
export type Me = Schemas['Me'];
export type OtpChallenge = Schemas['OtpChallenge'];
export type RegistrationStatus = Schemas['RegistrationStatus'];
export type JoinEligibility = Schemas['JoinEligibility'];
export type MeetingDetail = Schemas['MeetingDetail'];
export type SharedJoinCode = Schemas['SharedJoinCode'];
type WebSignIn = Schemas['WebSignIn'];
type WebSession = Schemas['WebSession'];

/** Something went wrong that the person can be told about. `message` is ready to show. */
export class Failure extends Error {
  constructor(
    message: string,
    /** The API's error code, or NETWORK when it couldn't be reached. Branch on this. */
    readonly code: string,
    readonly status = 0,
    readonly details: unknown = null,
  ) {
    super(message);
  }

  detail(key: string): unknown {
    return typeof this.details === 'object' && this.details !== null
      ? (this.details as Record<string, unknown>)[key]
      : undefined;
  }
}

const OFFLINE =
  'You’re offline or the server can’t be reached. Check your connection and try again.';
const TIMEOUT_MS = 20_000;
/** A token this close to its end is replaced before it is used. */
const EARLY_MS = 60_000;

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** May use the admin pages. The API checks the role itself, on every call. */
export const isAdmin = ({ user, session }: Me) =>
  user.status === 'ACTIVE' && session.scope === 'FULL' && user.roles.includes('ADMIN');

/** One page of a list. */
export interface Paged<T> {
  items: T[];
  page: number;
  total: number;
  totalPages: number;
}

interface Envelope<T> {
  data: T;
  meta?: Omit<Paged<T>, 'items'>;
}

/**
 * Calls to the API, on this site's own origin (Caddy passes them on). The access token lives only
 * here, in memory; the refresh token is in a cookie no script can read (ADR-006).
 */
export class Api {
  private token: { value: string; expiresAt: number } | null = null;
  private refreshing: Promise<Me> | null = null;

  private signedOut: ((failure: Failure) => void) | null = null;

  /** Told when the session ends and can't be refreshed: signed out, replaced, suspended, expired. */
  whenSignedOut(listener: (failure: Failure) => void): () => void {
    this.signedOut = listener;
    return () => {
      this.signedOut = null;
    };
  }

  // ---- Signing in --------------------------------------------------------

  requestCode(phone: string): Promise<OtpChallenge> {
    return this.send('POST', '/auth/otp/request', { phone });
  }

  async verify(challengeId: string, code: string): Promise<Me> {
    const result = await this.send<WebSignIn>('POST', '/auth/web/verify', {
      challengeId,
      code,
      ...describeBrowser(navigator.userAgent),
    });
    this.keep(result);
    return result.me;
  }

  /** A new access token from the cookie. Calls made at the same time share one request. */
  refresh(): Promise<Me> {
    this.refreshing ??= this.send<WebSession>('POST', '/auth/web/refresh')
      .then((session) => {
        this.keep(session);
        return session.me;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  /** Called every few minutes while the page is open. A blip is ignored; an ended session isn't. */
  async keepAlive(): Promise<void> {
    try {
      await this.refresh();
    } catch (error) {
      if (error instanceof Failure && endsSession(error)) this.ended(error);
    }
  }

  async signOut(): Promise<void> {
    this.token = null;
    await this.send('POST', '/auth/web/logout');
  }

  register(name: string): Promise<RegistrationStatus> {
    return this.authed('PATCH', '/auth/registration', { name });
  }

  registration(): Promise<RegistrationStatus> {
    return this.authed('GET', '/auth/registration-status');
  }

  // ---- Classes -----------------------------------------------------------

  joinByCode(code: string): Promise<JoinEligibility> {
    return this.authed('POST', '/meetings/join-by-code', { code });
  }

  /** Re-checks every rule and, for a live class, gives a ticket into the room. */
  join(meetingId: string, code: string | null): Promise<JoinEligibility> {
    return this.authed('POST', `/meetings/${meetingId}/join`, code ? { code } : {});
  }

  meeting(meetingId: string): Promise<MeetingDetail> {
    return this.authed('GET', `/meetings/${meetingId}`);
  }

  start(meetingId: string): Promise<MeetingDetail> {
    return this.authed('POST', `/meetings/${meetingId}/start`);
  }

  end(meetingId: string): Promise<MeetingDetail> {
    return this.authed('POST', `/meetings/${meetingId}/end`);
  }

  sharedCode(meetingId: string): Promise<SharedJoinCode> {
    return this.authed('GET', `/meetings/${meetingId}/join-code`);
  }

  // ---- Host controls -----------------------------------------------------

  setLocked(meetingId: string, locked: boolean): Promise<MeetingDetail> {
    return this.authed('POST', `/meetings/${meetingId}/${locked ? 'lock' : 'unlock'}`);
  }

  async muteAll(meetingId: string): Promise<number> {
    const { muted } = await this.authed<{ muted: number }>(
      'POST',
      `/meetings/${meetingId}/mute-all`,
    );
    return muted;
  }

  mute(meetingId: string, userId: string): Promise<unknown> {
    return this.authed('POST', `/meetings/${meetingId}/participants/${userId}/mute`, {
      source: 'MICROPHONE',
    });
  }

  remove(meetingId: string, userId: string): Promise<unknown> {
    return this.authed('POST', `/meetings/${meetingId}/participants/${userId}/remove`, {
      ban: false,
    });
  }

  // ---- Admin pages (src/admin) --------------------------------------------

  get<T>(path: string): Promise<T> {
    return this.authed('GET', path);
  }

  async list<T>(path: string, page: number): Promise<Paged<T>> {
    const url = `${path}${path.includes('?') ? '&' : '?'}page=${page}`;
    // A student's attendance carries its list with their totals; every other list is the data.
    const { data, meta } = await this.authedEnvelope<T[] | { records: T[] }>('GET', url);
    const items = Array.isArray(data) ? data : data.records;
    return {
      items,
      page: meta?.page ?? 1,
      total: meta?.total ?? items.length,
      totalPages: meta?.totalPages ?? 1,
    };
  }

  change<T>(method: Exclude<Method, 'GET'>, path: string, body?: unknown): Promise<T> {
    return this.authed(method, path, body);
  }

  // ---- Plumbing ----------------------------------------------------------

  private keep(session: { accessToken: string; accessTokenExpiresAt: string }): void {
    this.token = {
      value: session.accessToken,
      expiresAt: Date.parse(session.accessTokenExpiresAt),
    };
  }

  /** With the access token, refreshed first when it is about to end, or once after a 401. */
  private async authed<T>(method: Method, path: string, body?: unknown): Promise<T> {
    return (await this.authedEnvelope<T>(method, path, body)).data;
  }

  private async authedEnvelope<T>(
    method: Method,
    path: string,
    body?: unknown,
  ): Promise<Envelope<T>> {
    try {
      if (!this.token || this.token.expiresAt - Date.now() < EARLY_MS) await this.refresh();
      try {
        return await this.request<T>(method, path, body, true);
      } catch (error) {
        if (!(error instanceof Failure) || error.status !== 401) throw error;
        await this.refresh();
        return await this.request<T>(method, path, body, true);
      }
    } catch (error) {
      if (error instanceof Failure && endsSession(error)) this.ended(error);
      throw error;
    }
  }

  private ended(failure: Failure): void {
    this.token = null;
    this.signedOut?.(failure);
  }

  private async send<T>(method: Method, path: string, body?: unknown): Promise<T> {
    return (await this.request<T>(method, path, body)).data;
  }

  private async request<T>(
    method: Method,
    path: string,
    body?: unknown,
    auth = false,
  ): Promise<Envelope<T>> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && this.token) headers['Authorization'] = `Bearer ${this.token.value}`;
    // Another site's page can't send this header, so it can't use the cookie (ADR-006).
    if (path.startsWith('/auth/web/')) headers['X-Musa-Web'] = '1';

    let response: Response;
    let payload: unknown;
    try {
      response = await fetch(`/api/v1${path}`, {
        method,
        headers,
        body: body === undefined ? null : JSON.stringify(body),
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      payload = response.status === 204 ? { data: undefined } : await response.json();
    } catch {
      throw new Failure(OFFLINE, 'NETWORK');
    }
    const envelope = payload as Envelope<T> & {
      error?: { code: string; message: string; details?: unknown };
    };
    if (!response.ok) {
      const { error } = envelope;
      throw new Failure(
        error?.message ?? 'Something went wrong. Please try again.',
        error?.code ?? 'UNEXPECTED',
        response.status,
        error?.details,
      );
    }
    return envelope;
  }
}

/** The account or session itself was refused, so trying again can't help. */
export function endsSession(failure: Failure): boolean {
  return (
    failure.status === 401 ||
    ['ACCOUNT_SUSPENDED', 'ACCOUNT_DEACTIVATED', 'ACCOUNT_REJECTED'].includes(failure.code)
  );
}
