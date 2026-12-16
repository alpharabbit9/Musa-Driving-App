// Load test for the API (plan.md Phase 12): a whole class signs in, looks around the app and
// joins at the same moment. See README.md for how to run it and what it needs.
//
// Each virtual user is one phone with its own address (X-Forwarded-For, trusted because the API
// runs with TRUST_PROXY_HOPS=1), so the real rate limits are on and nothing is switched off.
import http from 'k6/http';
import exec from 'k6/execution';
import { check, fail, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://localhost:3000';
const STUDENTS = Number(__ENV.STUDENTS || 150);
/** Everyone signs in during this many seconds. */
const SIGN_IN_SECONDS = Number(__ENV.SIGN_IN_SECONDS || 60);
/** Then they use the app until the class opens… */
const BROWSE_SECONDS = Number(__ENV.BROWSE_SECONDS || 60);
/** …and all join within this many seconds. */
const JOIN_SECONDS = Number(__ENV.JOIN_SECONDS || 20);
/** Seconds someone looks at a screen before opening the next one. */
const THINK_SECONDS = Number(__ENV.THINK_SECONDS || 6);
/** Then each phone keeps doing what a phone does during class. */
const CLASS_SECONDS = Number(__ENV.CLASS_SECONDS || 60);

// Only this machine: the test fills a database and uses the developer mailbox.
if (!/^http:\/\/(localhost|127\.0\.0\.1|host\.docker\.internal)(:\d+)?$/.test(BASE)) {
  throw new Error(`Refusing to load-test ${BASE}. Use a local API.`);
}

const joined = new Counter('students_joined');
const signInTime = new Trend('sign_in_time', true);

export const options = {
  scenarios: {
    class: {
      executor: 'per-vu-iterations',
      vus: STUDENTS,
      iterations: 1,
      maxDuration: '15m',
    },
  },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  // Proposed targets; the owner agrees the final ones (PRD §12.6).
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{kind:read}': ['p(95)<500', 'p(99)<1000'],
    'http_req_duration{kind:sign-in}': ['p(95)<800'],
    'http_req_duration{kind:join}': ['p(95)<1000', 'p(99)<2000'],
    'http_req_duration{kind:refresh}': ['p(95)<500'],
    students_joined: [`count>=${STUDENTS}`],
    // One line each in the summary.
    'http_req_duration{name:GET /meetings}': ['p(95)<500'],
    'http_req_duration{name:GET /users/me/attendance}': ['p(95)<500'],
    'http_req_duration{name:GET /notifications/unread-count}': ['p(95)<500'],
    'http_req_duration{name:POST /auth/otp/request}': ['p(95)<800'],
    'http_req_duration{name:POST /auth/otp/verify}': ['p(95)<800'],
  },
};

const phoneFor = (n) => `+447700900${String(n).padStart(3, '0')}`;

/** One phone: its address, its tokens and a `call` that tags every request. */
function device(ip) {
  const state = { access: null, refresh: null };
  const call = (method, path, body, kind) => {
    const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip };
    if (state.access) headers.authorization = `Bearer ${state.access}`;
    const name = `${method} ${path.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')}`;
    return http.request(method, `${BASE}/api/v1${path}`, body ? JSON.stringify(body) : null, {
      headers,
      tags: { name, kind },
    });
  };
  return { state, call };
}

function signIn(phone, dev) {
  const asked = dev.call('POST', '/auth/otp/request', { phone }, 'sign-in');
  if (asked.status !== 200) fail(`code request for a student answered ${asked.status}`);
  let code = null;
  for (let i = 0; i < 20 && !code; i++) {
    const box = dev.call('GET', '/dev/sms', null, 'mailbox');
    const text = (box.json('data') || []).find((message) => message.to === phone);
    code = text && (/\b(\d{6})\b/.exec(text.body) || [])[1];
    if (!code) sleep(0.2);
  }
  if (!code) fail('no code arrived');
  const res = dev.call(
    'POST',
    '/auth/otp/verify',
    {
      challengeId: asked.json('data.challengeId'),
      code,
      device: { platform: 'ANDROID', model: 'load', appVersion: '1.0.0+1' },
    },
    'sign-in',
  );
  if (res.status !== 200) fail(`sign-in answered ${res.status}`);
  dev.state.access = res.json('data.tokens.accessToken');
  dev.state.refresh = res.json('data.tokens.refreshToken');
  signInTime.add(asked.timings.duration + res.timings.duration);
}

export function setup() {
  const admin = device('10.9.0.1');
  signIn(phoneFor(1), admin);
  const settings = admin.call('PATCH', '/admin/settings', { videoEnabled: true }, 'setup');
  if (settings.status !== 200) fail(`turning video on answered ${settings.status}`);
  const host = device('10.9.0.2');
  signIn(phoneFor(2), host);
  const groupId = host.call('GET', '/instructor/groups', null, 'setup').json('data.0.id');
  const made = host.call(
    'POST',
    '/meetings',
    { groupId, title: 'Load test class', type: 'INSTANT' },
    'setup',
  );
  if (made.status !== 201) fail(`starting the class answered ${made.status}: ${made.body}`);
  return {
    start: Date.now(),
    meetingId: made.json('data.meeting.id'),
    code: made.json('data.joinCode.code'),
    hostAccess: host.state.access,
  };
}

const sleepUntil = (time) => sleep(Math.max(0, (time - Date.now()) / 1000));

/** The app asks for these together when Home opens. */
function openHome(dev) {
  for (const path of [
    '/auth/me',
    '/meetings?when=upcoming',
    '/notifications/unread-count',
    '/users/me/groups',
  ]) {
    const res = dev.call('GET', path, null, 'read');
    check(res, { 'home loads': (r) => r.status === 200 });
  }
}

export default function (data) {
  const n = exec.vu.idInTest - 1;
  const dev = device(`10.1.${Math.floor(n / 250)}.${(n % 250) + 1}`);

  sleep((n / STUDENTS) * SIGN_IN_SECONDS);
  signIn(phoneFor(100 + n), dev);

  const opens = data.start + (SIGN_IN_SECONDS + BROWSE_SECONDS) * 1000;
  while (Date.now() < opens) {
    openHome(dev);
    for (const path of ['/meetings?when=past', '/users/me/attendance', '/notifications']) {
      check(dev.call('GET', path, null, 'read'), { 'lists load': (r) => r.status === 200 });
      sleep(THINK_SECONDS * (0.5 + Math.random()));
    }
  }

  // Tokens last 15 minutes, so some phones refresh right before class.
  sleepUntil(opens + Math.random() * JOIN_SECONDS * 1000);
  const renewed = dev.call(
    'POST',
    '/auth/session/refresh',
    { refreshToken: dev.state.refresh },
    'refresh',
  );
  if (check(renewed, { 'session renews': (r) => r.status === 200 })) {
    dev.state.access = renewed.json('data.accessToken') || renewed.json('data.tokens.accessToken');
  }
  const res = dev.call('POST', `/meetings/${data.meetingId}/join`, { code: data.code }, 'join');
  const ok = check(res, {
    'gets a room ticket': (r) => r.status === 200 && !!r.json('data.connection.token'),
  });
  if (ok) joined.add(1);
  else if (n < 3) console.error(`join answered ${res.status}: ${res.body}`);

  const over = Date.now() + CLASS_SECONDS * 1000;
  while (Date.now() < over) {
    dev.call('GET', `/meetings/${data.meetingId}`, null, 'read');
    dev.call('GET', '/notifications/unread-count', null, 'read');
    sleep(10 + Math.random() * 10);
  }
}

export function teardown(data) {
  const host = device('10.9.0.2');
  host.state.access = data.hostAccess;
  host.call('POST', `/meetings/${data.meetingId}/end`, {}, 'setup');
}
