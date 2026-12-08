import { describe, expect, it } from 'vitest';
import {
  OutboxPayloadError,
  OutboxWriter,
  type OutboxPublisher,
} from '../../src/infrastructure/outbox/outbox.js';
import type { Tx } from '../../src/infrastructure/database/transaction.js';
import { changedFields } from '../../src/shared/audit/audit-log.js';
import {
  findPage,
  MAX_PAGE_SIZE,
  pageQuerySchema,
  sortQuerySchema,
  toSkipTake,
} from '../../src/shared/http/pagination.js';
import { isFictionalUkNumber, normalizePhone } from '../../src/shared/phone/phone.js';
import { IdentifierHasher } from '../../src/shared/security/identifier-hash.js';
import { findSecretKeys, toSafeJson } from '../../src/shared/security/safe-json.js';

describe('pagination', () => {
  it('defaults to page 1 of 20 and caps the page size', () => {
    expect(pageQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(pageQuerySchema.parse({ page: '3', pageSize: '50' })).toEqual({ page: 3, pageSize: 50 });
    expect(pageQuerySchema.safeParse({ pageSize: String(MAX_PAGE_SIZE + 1) }).success).toBe(false);
    expect(pageQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(toSkipTake({ page: 3, pageSize: 20 })).toEqual({ skip: 40, take: 20 });
  });

  it('runs the count and the page with the same authorised filter', async () => {
    const seen: unknown[] = [];
    const where = { groupId: 'visible-only' };
    const page = await findPage({ page: 2, pageSize: 2 }, where, {
      count: (w) => {
        seen.push(w);
        return Promise.resolve(5);
      },
      find: (w, skip, take) => {
        seen.push(w);
        return Promise.resolve([`item-${skip}`, `item-${skip + take - 1}`]);
      },
    });
    expect(seen).toEqual([where, where]);
    expect(page).toEqual({
      items: ['item-2', 'item-3'],
      meta: { page: 2, pageSize: 2, total: 5, totalPages: 3 },
    });
  });

  it('only sorts by allowlisted fields', () => {
    const sort = sortQuerySchema(['startsAt', 'title'], '-startsAt');
    expect(sort.parse(undefined)).toEqual({ field: 'startsAt', direction: 'desc' });
    expect(sort.parse('title')).toEqual({ field: 'title', direction: 'asc' });
    expect(sort.safeParse('phoneE164').success).toBe(false);
  });
});

describe('safe JSON for audit, security events and outbox', () => {
  it('redacts secret-bearing keys at any depth and normalises values', () => {
    const safe = toSafeJson({
      id: 'u1',
      refreshTokenHash: 'abc',
      nested: { joinCode: 'ABCD-EFGH', otp: '123456', code: '999', errorCode: 'X' },
      at: new Date('2026-12-08T10:00:00Z'),
      big: 10n,
      skip: undefined,
    });
    expect(safe).toEqual({
      id: 'u1',
      refreshTokenHash: '[REDACTED]',
      nested: { joinCode: '[REDACTED]', otp: '[REDACTED]', code: '[REDACTED]', errorCode: 'X' },
      at: '2026-12-08T10:00:00.000Z',
      big: '10',
    });
    expect(findSecretKeys({ a: { accessToken: 'x' }, b: [1] })).toEqual(['a.accessToken']);
  });

  it('changedFields keeps only what changed', () => {
    const before = { name: 'Sam', status: 'PENDING_APPROVAL', phoneE164: '+447700900123' };
    const after = { ...before, status: 'ACTIVE' };
    expect(changedFields(before, after, ['name', 'status'])).toEqual({
      before: { status: 'PENDING_APPROVAL' },
      after: { status: 'ACTIVE' },
    });
  });
});

describe('OutboxWriter', () => {
  function fakeTx(rows: unknown[]): Tx {
    return {
      outboxEvent: {
        create: (args: { data: unknown }) => {
          rows.push(args.data);
          return Promise.resolve({ id: `evt-${rows.length}` });
        },
      },
    } as unknown as Tx;
  }

  it('writes the row in the transaction and publishes only after commit', async () => {
    const published: string[][] = [];
    const publisher: OutboxPublisher = {
      publish: (ids) => {
        published.push(ids);
        return Promise.resolve();
      },
    };
    const hooks: (() => Promise<unknown> | undefined)[] = [];
    const rows: unknown[] = [];

    const id = await new OutboxWriter(publisher).write(
      fakeTx(rows),
      { afterCommit: (hook) => hooks.push(hook) },
      {
        type: 'meeting.created',
        aggregateType: 'meeting',
        aggregateId: 'm1',
        payload: { meetingId: 'm1' },
      },
    );

    expect(id).toBe('evt-1');
    expect(rows).toEqual([
      expect.objectContaining({ type: 'meeting.created', payload: { meetingId: 'm1' } }),
    ]);
    expect(published).toEqual([]);
    await hooks[0]?.();
    expect(published).toEqual([['evt-1']]);
  });

  it('refuses payloads that carry secrets, failing the transaction', async () => {
    const rows: unknown[] = [];
    await expect(
      new OutboxWriter({ publish: () => Promise.resolve() }).write(
        fakeTx(rows),
        { afterCommit: () => undefined },
        {
          type: 'meeting.created',
          aggregateType: 'meeting',
          aggregateId: 'm1',
          payload: { meetingId: 'm1', joinCode: 'ABCD-EFGH' },
        },
      ),
    ).rejects.toBeInstanceOf(OutboxPayloadError);
    expect(rows).toEqual([]);
  });

  it('leaves future events to the sweep instead of publishing now', async () => {
    const hooks: unknown[] = [];
    await new OutboxWriter({ publish: () => Promise.resolve() }).write(
      fakeTx([]),
      { afterCommit: (hook) => hooks.push(hook) },
      {
        type: 'meeting.updated',
        aggregateType: 'meeting',
        aggregateId: 'm1',
        payload: {},
        availableAt: new Date(Date.now() + 60_000),
      },
    );
    expect(hooks).toEqual([]);
  });
});

describe('phone numbers', () => {
  it('normalises UK numbers to E.164 with +44 as the default region', () => {
    expect(normalizePhone('07400 123456', { allowFictional: false })).toMatchObject({
      ok: true,
      e164: '+447400123456',
      country: 'GB',
    });
    expect(normalizePhone('+44 20 7946 0000', { allowFictional: false })).toMatchObject({
      ok: true,
      e164: '+442079460000',
    });
  });

  it('accepts other countries with their code, e.g. Bangladesh testers', () => {
    expect(normalizePhone('+880 1712-345678', { allowFictional: false })).toMatchObject({
      ok: true,
      e164: '+8801712345678',
      country: 'BD',
    });
  });

  it('rejects invalid input', () => {
    for (const input of ['', '12345', 'not a number', '+44 1234', '0'.repeat(40)]) {
      expect(normalizePhone(input, { allowFictional: true }).ok).toBe(false);
    }
  });

  it('accepts Ofcom drama numbers only when allowed (development data)', () => {
    expect(isFictionalUkNumber('+447700900123')).toBe(true);
    expect(normalizePhone('07700 900123', { allowFictional: true })).toMatchObject({
      ok: true,
      e164: '+447700900123',
      fictional: true,
    });
    expect(normalizePhone('07700 900123', { allowFictional: false }).ok).toBe(false);
  });
});

describe('IdentifierHasher', () => {
  it('is keyed, deterministic and namespaced by kind', () => {
    const a = new IdentifierHasher('a'.repeat(32));
    const b = new IdentifierHasher('b'.repeat(32));
    expect(a.hash('phone', '+447700900123')).toBe(a.hash('phone', '+447700900123'));
    expect(a.hash('phone', '+447700900123')).not.toBe(b.hash('phone', '+447700900123'));
    expect(a.hash('phone', '1.2.3.4')).not.toBe(a.hash('ip', '1.2.3.4'));
    expect(a.hash('ip', '1.2.3.4')).toMatch(/^[a-f0-9]{64}$/);
  });
});
