import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Api, Failure } from '@/lib/api';

type Answer = { status: number; body?: unknown } | 'offline';
const calls: { path: string; init: RequestInit }[] = [];
let answers: Record<string, Answer[]>;

const session = (token: string, seconds = 900) => ({
  status: 200,
  body: {
    data: {
      accessToken: token,
      accessTokenExpiresAt: new Date(Date.now() + seconds * 1000).toISOString(),
      me: {},
    },
  },
});
const refused = (status: number, code: string, details: unknown = null) => ({
  status,
  body: { error: { code, message: `${code}!`, details } },
});
const ok = (data: unknown) => ({ status: 200, body: { data } });
const REFRESH = '/auth/web/refresh';
const paths = () => calls.map((call) => call.path);
const header = (index: number, name: string) =>
  (calls[index]?.init.headers as Record<string, string>)[name];

beforeEach(() => {
  calls.length = 0;
  answers = {};
  vi.stubGlobal('navigator', { userAgent: 'test' });
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const path = url.replace('/api/v1', '');
    calls.push({ path, init });
    const queue = answers[path] ?? [];
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    if (!answer || answer === 'offline') return Promise.reject(new TypeError('failed'));
    return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the API client', () => {
  it('shares one refresh between calls made together, then uses its token', async () => {
    answers = {
      [REFRESH]: [session('one')],
      '/meetings/a': [ok({ id: 'a' })],
      '/meetings/b': [ok({ id: 'b' })],
    };
    const api = new Api();
    await Promise.all([api.meeting('a'), api.meeting('b')]);
    expect(paths().filter((path) => path === REFRESH)).toHaveLength(1);
    expect(header(0, 'X-Musa-Web')).toBe('1');
    expect(header(1, 'Authorization')).toBe('Bearer one');
    expect(header(1, 'X-Musa-Web')).toBeUndefined();
  });

  it('replaces a token that is about to end, and one the API refuses, once', async () => {
    answers = {
      [REFRESH]: [session('short', 30), session('two'), session('three')],
      '/meetings/a': [refused(401, 'UNAUTHENTICATED'), ok({ id: 'a' })],
    };
    const api = new Api();
    await api.refresh();
    await expect(api.meeting('a')).resolves.toEqual({ id: 'a' });
    expect(paths()).toEqual([REFRESH, REFRESH, '/meetings/a', REFRESH, '/meetings/a']);
    expect(header(4, 'Authorization')).toBe('Bearer three');
  });

  it('says when the session has ended, but not when the network dropped', async () => {
    const ended: Failure[] = [];
    const api = new Api();
    api.whenSignedOut((failure) => ended.push(failure));

    answers = { [REFRESH]: ['offline'] };
    await expect(api.meeting('a')).rejects.toMatchObject({ code: 'NETWORK' });
    await api.keepAlive();
    expect(ended).toHaveLength(0);

    answers = { [REFRESH]: [refused(401, 'SESSION_REVOKED', { reason: 'ADMIN_REVOKED' })] };
    await api.keepAlive();
    expect(ended).toHaveLength(1);
    expect(ended[0]?.detail('reason')).toBe('ADMIN_REVOKED');
  });

  it('passes on the API’s own words, and copes with a reply that isn’t from it', async () => {
    answers = { '/auth/otp/request': [refused(429, 'RATE_LIMITED', { retryAfterSeconds: 9 })] };
    const api = new Api();
    await expect(api.requestCode('+447700900123')).rejects.toMatchObject({
      message: 'RATE_LIMITED!',
      status: 429,
    });
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>', { status: 502 })));
    await expect(api.requestCode('+447700900123')).rejects.toBeInstanceOf(Failure);
  });
});
