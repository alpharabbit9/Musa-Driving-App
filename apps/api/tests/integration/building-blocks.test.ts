import { Queue } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { withTransaction } from '../../src/infrastructure/database/transaction.js';
import {
  BullMqOutboxPublisher,
  OutboxWriter,
  type OutboxJobData,
} from '../../src/infrastructure/outbox/outbox.js';
import { queueConnection, QueueName } from '../../src/infrastructure/queue/queues.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../../src/shared/audit/audit-log.js';
import { IdentifierHasher } from '../../src/shared/security/identifier-hash.js';
import { SecurityEventWriter } from '../../src/shared/security/security-events.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';

let db: Database;
let queue: Queue<OutboxJobData>;
let deps: { db: Database; logger: typeof silentLogger };

beforeAll(async () => {
  const env = loadEnv();
  db = connectTestDb();
  deps = { db, logger: silentLogger };
  // A separate prefix keeps test jobs away from anything else in this Redis database.
  queue = new Queue<OutboxJobData>(QueueName.OUTBOX, {
    connection: queueConnection(env.REDIS_URL),
    prefix: 'bull-test',
  });
  await queue.waitUntilReady();
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(db);
  await queue.obliterate({ force: true });
});

class Rollback extends Error {}

describe('withTransaction', () => {
  it('runs after-commit hooks only when the transaction commits', async () => {
    const ran: string[] = [];
    await withTransaction(deps, async (tx, ctx) => {
      await createUserIn(tx);
      ctx.afterCommit(() => {
        ran.push('committed');
        return undefined;
      });
    });
    await expect(
      withTransaction(deps, async (tx, ctx) => {
        await createUserIn(tx);
        ctx.afterCommit(() => {
          ran.push('rolled back');
          return undefined;
        });
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);

    expect(ran).toEqual(['committed']);
    expect(await db.user.count()).toBe(1);
  });

  it('does not fail a committed transaction when a hook fails', async () => {
    const result = await withTransaction(deps, async (tx, ctx) => {
      await createUserIn(tx);
      ctx.afterCommit(() => Promise.reject(new Error('Redis down')));
      return 'done';
    });
    expect(result).toBe('done');
    expect(await db.user.count()).toBe(1);
  });
});

async function createUserIn(tx: Parameters<Parameters<typeof withTransaction>[1]>[0]) {
  return tx.user.create({
    data: { phoneE164: `+44770090${Math.floor(1000 + Math.random() * 8999)}`, status: 'ACTIVE' },
  });
}

describe('audit log', () => {
  it('commits and rolls back with the change it describes', async () => {
    const admin = await createUser(db, { roles: ['ADMIN'] });
    await expect(
      withTransaction(deps, async (tx) => {
        await writeAuditLog(tx, {
          actor: { userId: admin.id },
          action: AuditAction.ACCOUNT_APPROVED,
          target: { type: AuditTarget.USER, id: 'u1' },
        });
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
    expect(await db.auditLog.count()).toBe(0);
  });

  it('stores actor, action, target, safe before/after and the request id', async () => {
    const admin = await createUser(db, { roles: ['ADMIN'] });
    await withTransaction(deps, (tx) =>
      writeAuditLog(tx, {
        actor: { userId: admin.id },
        action: AuditAction.SESSION_REVOKED,
        target: { type: AuditTarget.SESSION, id: 's1' },
        before: { revokedAt: null, refreshTokenHash: 'abc123' },
        after: { revokedAt: new Date('2026-12-08T10:00:00Z'), revocationReason: 'ADMIN_REVOKED' },
        metadata: { reason: 'Lost phone' },
        requestId: 'req_test_1234',
      }),
    );
    const row = await db.auditLog.findFirstOrThrow();
    expect(row).toMatchObject({
      actorId: admin.id,
      action: 'session.revoked',
      targetType: 'session',
      targetId: 's1',
      before: { revokedAt: null, refreshTokenHash: '[REDACTED]' },
      after: { revokedAt: '2026-12-08T10:00:00.000Z', revocationReason: 'ADMIN_REVOKED' },
      metadata: { reason: 'Lost phone' },
      requestId: 'req_test_1234',
    });
  });

  it('records system actors without a user', async () => {
    await writeAuditLog(db, {
      actor: { system: 'worker:cleanup' },
      action: AuditAction.SESSION_REVOKED,
      target: { type: AuditTarget.SESSION },
    });
    expect(await db.auditLog.findFirstOrThrow()).toMatchObject({
      actorId: null,
      metadata: { systemActor: 'worker:cleanup' },
    });
  });
});

describe('outbox (transactional write + post-commit enqueue)', () => {
  const event = {
    type: 'meeting.created' as const,
    aggregateType: 'meeting',
    aggregateId: '01936b2e-0000-7000-8000-0000000000e1',
    payload: { meetingId: '01936b2e-0000-7000-8000-0000000000e1' },
  };

  it('writes the event with the change and enqueues a job whose id is the event id', async () => {
    const writer = new OutboxWriter(new BullMqOutboxPublisher(queue));
    const eventId = await withTransaction(deps, (tx, ctx) => writer.write(tx, ctx, event));

    const row = await db.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(row).toMatchObject({ status: 'PENDING', type: 'meeting.created', attempts: 0 });

    const job = await queue.getJob(eventId);
    expect(job?.name).toBe('outbox.dispatch');
    expect(job?.data).toEqual({ eventId });
  });

  it('writes nothing and enqueues nothing when the transaction rolls back', async () => {
    const writer = new OutboxWriter(new BullMqOutboxPublisher(queue));
    await expect(
      withTransaction(deps, async (tx, ctx) => {
        await writer.write(tx, ctx, event);
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
    expect(await db.outboxEvent.count()).toBe(0);
    expect(await queue.getJobCounts()).toMatchObject({ waiting: 0, delayed: 0 });
  });

  it('enqueuing the same event twice is a no-op (idempotent fast path + sweep)', async () => {
    const publisher = new BullMqOutboxPublisher(queue);
    const writer = new OutboxWriter(publisher);
    const eventId = await withTransaction(deps, (tx, ctx) => writer.write(tx, ctx, event));
    await publisher.publish([eventId]);
    expect((await queue.getJobCounts()).waiting).toBe(1);
  });
});

describe('security events', () => {
  it('stores the IP address only as a keyed hash', async () => {
    const hasher = new IdentifierHasher('test_only_identifier_hash_secret_not_for_real_use');
    const writer = new SecurityEventWriter(hasher, silentLogger);
    const user = await createUser(db);
    await writer.record(db, {
      type: 'refresh_token.reuse',
      severity: 'CRITICAL',
      userId: user.id,
      ip: '203.0.113.7',
      metadata: { rotationCount: 4, refreshToken: 'should-not-be-stored' },
    });
    const row = await db.securityEvent.findFirstOrThrow();
    expect(row.ipHash).toBe(hasher.hash('ip', '203.0.113.7'));
    expect(JSON.stringify(row)).not.toContain('203.0.113.7');
    expect(row.metadata).toEqual({ rotationCount: 4, refreshToken: '[REDACTED]' });
  });
});
