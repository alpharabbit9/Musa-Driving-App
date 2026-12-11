import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { scrubEvent, scrubText } from '../../src/infrastructure/monitoring/error-reporter.js';
import {
  TwilioSmsError,
  TwilioSmsProvider,
} from '../../src/infrastructure/sms/twilio-sms-provider.js';
import { backupKey, libpqConnection, runBackup, type SpawnFn } from '../../src/jobs/backup.js';
import { checkNeonUsage } from '../../src/jobs/neon-usage.js';
import { FakeObjectStorage } from '../helpers/fake-storage.js';
import { silentLogger } from '../helpers/test-app.js';

/** plan.md Phase 8: Twilio SMS, Sentry scrubbing, database backups and the Neon usage check. */

const SID = `AC${'0'.repeat(32)}`;

function jsonResponse(status: number, body: object): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('TwilioSmsProvider', () => {
  it('posts the message with basic auth and the messaging service', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse(201, { sid: 'SM1', status: 'queued' })),
    );
    const sms = new TwilioSmsProvider(
      { accountSid: SID, authToken: 'secret-token', messagingServiceSid: `MG${'1'.repeat(32)}` },
      silentLogger,
      fetchImpl,
    );
    await sms.send({ to: '+447700900123', body: 'Your code is 123456' });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
    const headers = init?.headers as Record<string, string>;
    expect(headers['authorization']).toBe(
      `Basic ${Buffer.from(`${SID}:secret-token`).toString('base64')}`,
    );
    const form = new URLSearchParams(init?.body as string);
    expect(form.get('To')).toBe('+447700900123');
    expect(form.get('Body')).toBe('Your code is 123456');
    expect(form.get('MessagingServiceSid')).toBe(`MG${'1'.repeat(32)}`);
    expect(form.get('From')).toBeNull();
  });

  it('uses From without a messaging service', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(jsonResponse(201, {})));
    const sms = new TwilioSmsProvider(
      { accountSid: SID, authToken: 't', from: 'MusaTheory' },
      silentLogger,
      fetchImpl,
    );
    await sms.send({ to: '+8801712345678', body: 'x' });
    const form = new URLSearchParams(fetchImpl.mock.calls[0]?.[1]?.body as string);
    expect(form.get('From')).toBe('MusaTheory');
  });

  it('throws with the Twilio error code and never logs the body', async () => {
    const logged: unknown[] = [];
    const logger = { ...silentLogger, error: (o: unknown) => logged.push(o) } as never;
    const sms = new TwilioSmsProvider(
      { accountSid: SID, authToken: 't', from: '+447700900000' },
      logger,
      () => Promise.resolve(jsonResponse(400, { code: 21211, message: 'Invalid To' })),
    );
    const error = await sms
      .send({ to: '+447700900123', body: 'code 654321' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TwilioSmsError);
    expect(error).toMatchObject({ status: 400, twilioCode: 21211 });
    expect(JSON.stringify(logged)).not.toContain('654321');
    expect(JSON.stringify(logged)).not.toContain('+447700900123');
  });
});

describe('Sentry scrubbing', () => {
  it('masks numbers and codes in text', () => {
    expect(scrubText('Failed for +44 7700 900123 with 123456 and ABCD-1234')).toBe(
      'Failed for [number] with [code] and [code]',
    );
  });

  it('keeps only the method, path and user id', () => {
    const event = scrubEvent({
      type: undefined,
      message: 'Text to +447700900123 failed',
      request: {
        method: 'POST',
        url: 'https://api.example.test/api/v1/auth/otp/request?phone=07700900123',
        headers: { authorization: 'Bearer x' },
        data: { phone: '07700900123' },
        cookies: { a: 'b' },
      },
      user: { id: 'u1', ip_address: '1.2.3.4', username: 'Sam' },
      extra: { body: 'secret' },
      breadcrumbs: [
        { category: 'console', message: 'log' },
        { category: 'http', message: 'GET /x?code=123456', data: { url: 'x' } },
      ],
      exception: { values: [{ type: 'Error', value: 'Bad number 07700900123' }] },
    });
    expect(event.request).toEqual({
      method: 'POST',
      url: 'https://api.example.test/api/v1/auth/otp/request',
    });
    expect(event.user).toEqual({ id: 'u1' });
    expect(event.extra).toBeUndefined();
    expect(event.message).toBe('Text to [number] failed');
    expect(event.exception?.values?.[0]?.value).toBe('Bad number [number]');
    expect(event.breadcrumbs).toHaveLength(1);
    expect(event.breadcrumbs?.[0]).toMatchObject({
      message: 'GET /x?code=[code]',
      data: undefined,
    });
  });
});

/** A fake pg_dump: writes `output` to stdout and exits with `code`. */
function fakeSpawn(
  output: string,
  code = 0,
  calls: { args: string[]; env: NodeJS.ProcessEnv }[] = [],
): SpawnFn {
  return (_command, args, options) => {
    calls.push({ args, env: options.env ?? {} });
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    // A stand-in with just what runBackup uses: the streams and the close event.
    const child = Object.assign(new EventEmitter(), {
      stdout,
      stderr,
      stdin: null,
    }) as unknown as ChildProcess;
    setImmediate(() => {
      if (output) stdout.write(output);
      stdout.end();
      if (code !== 0) stderr.write('pg_dump: error: connection failed');
      stderr.end();
      setImmediate(() => child.emit('close', code));
    });
    return child;
  };
}

describe('database backups', () => {
  const now = new Date('2026-12-09T02:15:00.000Z');
  const DAY = 24 * 3600 * 1000;

  it('names backups by environment and time', () => {
    expect(backupKey('staging', now)).toBe(
      'postgres/staging/2026/12/musa-staging-20261209T021500Z.dump',
    );
  });

  it('keeps the password out of the arguments and drops options libpq rejects', () => {
    const conn = libpqConnection(
      'postgresql://app:p%40ss@ep-x-pooler.eu-west-2.aws.neon.tech/musa?sslmode=require&schema=public&pgbouncer=true',
    );
    expect(conn.password).toBe('p@ss');
    expect(conn.url).toBe(
      'postgresql://app@ep-x-pooler.eu-west-2.aws.neon.tech/musa?sslmode=require',
    );
  });

  it('streams the dump into the bucket and prunes old backups only after success', async () => {
    const storage = new FakeObjectStorage(() => now);
    storage.put(
      'postgres/staging/2026/10/old.dump',
      Buffer.from('old'),
      'x',
      new Date(now.getTime() - 40 * DAY),
    );
    storage.put(
      'postgres/staging/2026/12/recent.dump',
      Buffer.from('r'),
      'x',
      new Date(now.getTime() - 2 * DAY),
    );
    storage.put(
      'postgres/production/2026/10/other.dump',
      Buffer.from('p'),
      'x',
      new Date(now.getTime() - 90 * DAY),
    );
    const calls: { args: string[]; env: NodeJS.ProcessEnv }[] = [];

    const result = await runBackup({
      databaseUrl: 'postgresql://app:pw@localhost:5432/musa',
      storage,
      logger: silentLogger,
      now: () => now,
      deployEnv: 'staging',
      retentionDays: 30,
      spawn: fakeSpawn('PGDMP-data', 0, calls),
    });

    expect(result).toEqual({
      key: 'postgres/staging/2026/12/musa-staging-20261209T021500Z.dump',
      sizeBytes: 10,
      removed: 1,
    });
    expect(storage.objects.get(result.key)?.bytes.toString()).toBe('PGDMP-data');
    expect(storage.objects.has('postgres/staging/2026/10/old.dump')).toBe(false);
    expect(storage.objects.has('postgres/staging/2026/12/recent.dump')).toBe(true);
    expect(storage.objects.has('postgres/production/2026/10/other.dump')).toBe(true);
    expect(calls[0]?.args).toContain('--format=custom');
    expect(calls[0]?.args.join(' ')).not.toContain('pw');
    expect(calls[0]?.env['PGPASSWORD']).toBe('pw');
  });

  it('fails, removes the partial object and keeps old backups when pg_dump fails', async () => {
    const storage = new FakeObjectStorage(() => now);
    storage.put(
      'postgres/staging/2026/10/old.dump',
      Buffer.from('old'),
      'x',
      new Date(now.getTime() - 40 * DAY),
    );
    await expect(
      runBackup({
        databaseUrl: 'postgresql://app:pw@localhost:5432/musa',
        storage,
        logger: silentLogger,
        now: () => now,
        deployEnv: 'staging',
        retentionDays: 30,
        spawn: fakeSpawn('partial', 1),
      }),
    ).rejects.toThrow(/pg_dump exited with 1: pg_dump: error: connection failed/);
    expect([...storage.objects.keys()]).toEqual(['postgres/staging/2026/10/old.dump']);
  });
});

describe('Neon usage check', () => {
  const base = {
    apiKey: 'k',
    projectId: 'p-1',
    limitHours: 100,
    alertPercent: 70,
    logger: silentLogger,
  };

  it('warns through the reporter past the threshold', async () => {
    const reporter = { enabled: true, capture: vi.fn(), warn: vi.fn(), flush: vi.fn() };
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse(200, { project: { compute_time_seconds: 75 * 3600 } })),
    );
    const usage = await checkNeonUsage({ ...base, reporter, fetch: fetchImpl });
    expect(usage).toMatchObject({ computeHours: 75, percent: 75, alerted: true });
    expect(reporter.warn).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://console.neon.tech/api/v2/projects/p-1');
  });

  it('stays quiet below it, and fails on a bad answer', async () => {
    const reporter = { enabled: true, capture: vi.fn(), warn: vi.fn(), flush: vi.fn() };
    const ok = await checkNeonUsage({
      ...base,
      reporter,
      fetch: () => Promise.resolve(jsonResponse(200, { project: { compute_time_seconds: 3600 } })),
    });
    expect(ok.alerted).toBe(false);
    expect(reporter.warn).not.toHaveBeenCalled();
    await expect(
      checkNeonUsage({ ...base, reporter, fetch: () => Promise.resolve(jsonResponse(401, {})) }),
    ).rejects.toThrow(/401/);
  });
});
