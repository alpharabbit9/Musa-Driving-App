import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { isUniqueViolation } from '../../src/infrastructure/database/transaction.js';
import {
  connectTestDb,
  createGroup,
  createSession,
  createUser,
  resetDatabase,
} from '../helpers/db.js';

/**
 * The database enforces the invariants itself (DATABASE_DESIGN §1.4), so a bug or a race in
 * application code cannot break them. Runs against the migrated test database.
 */

let db: Database;

beforeAll(() => {
  db = connectTestDb();
});
afterAll(async () => {
  await db.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(db);
});

function rejectsWith(promise: Promise<unknown>, pattern: RegExp) {
  return expect(promise).rejects.toSatisfy((err: unknown) =>
    pattern.test(JSON.stringify(err) + String(err)),
  );
}

describe('migrations', () => {
  it('applied every migration cleanly from an empty database', async () => {
    const onDisk = readdirSync(resolve(import.meta.dirname, '../../prisma/migrations'), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const applied = await db.$queryRaw<
      { migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }[]
    >`SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY migration_name`;

    expect(applied.map((row) => row.migration_name)).toEqual(onDisk);
    expect(applied.every((row) => row.finished_at !== null && row.rolled_back_at === null)).toBe(
      true,
    );
  });

  it('created the 25 domain tables of plan.md Phase 2, plus announcements (Phase 7)', async () => {
    const rows = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
      ORDER BY tablename`;
    expect(rows.map((row) => row.tablename)).toEqual(
      [
        'users',
        'roles',
        'user_roles',
        'otp_challenges',
        'sessions',
        'devices',
        'courses',
        'groups',
        'enrollments',
        'instructor_assignments',
        'meetings',
        'meeting_access_codes',
        'meeting_access',
        'meeting_restrictions',
        'attendance_sessions',
        'attendance_events',
        'attendance_summaries',
        'notifications',
        'notification_deliveries',
        'push_tokens',
        'files',
        'audit_logs',
        'security_events',
        'outbox_events',
        'platform_settings',
        'announcements',
      ].sort(),
    );
  });

  it('created the three roles, so production needs no seed', async () => {
    const roles = await db.role.findMany({ orderBy: { name: 'asc' } });
    expect(roles.map((role) => role.name)).toEqual(['STUDENT', 'INSTRUCTOR', 'ADMIN']);
  });
});

describe('users', () => {
  it('rejects a second account with the same phone number', async () => {
    await createUser(db, { phone: '+447700900500' });
    const err = await createUser(db, { phone: '+447700900500' }).catch((e: unknown) => e);
    expect(isUniqueViolation(err, 'users_phone_e164_uq')).toBe(true);
  });

  it('only stores phone numbers in E.164 form', async () => {
    await rejectsWith(createUser(db, { phone: '07700 900500' }), /users_phone_e164_format_ck/);
  });
});

describe('sessions: one active session per user (ADR-002)', () => {
  it('rejects a second active session for the same user', async () => {
    const user = await createUser(db);
    await createSession(db, user.id);
    const err = await createSession(db, user.id).catch((e: unknown) => e);
    expect(isUniqueViolation(err, 'sessions_one_active_per_user_uq')).toBe(true);
  });

  it('allows a new session once the old one is revoked', async () => {
    const user = await createUser(db);
    const first = await createSession(db, user.id);
    await db.session.update({
      where: { id: first.id },
      data: { revokedAt: new Date(), revocationReason: 'LOGOUT' },
    });
    await expect(createSession(db, user.id)).resolves.toMatchObject({ userId: user.id });
  });

  it('lets exactly one of several concurrent sign-ins win', async () => {
    const user = await createUser(db);
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => createSession(db, user.id)),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(isUniqueViolation(result.reason, 'sessions_one_active_per_user_uq')).toBe(true);
      }
    }
  });

  it('requires a revocation reason exactly when a session is revoked', async () => {
    const user = await createUser(db);
    const session = await createSession(db, user.id);
    await rejectsWith(
      db.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } }),
      /sessions_revocation_reason_ck/,
    );
  });
});

describe('enrollments and instructor assignments', () => {
  it('allows one active enrollment per student and group, but keeps removed ones', async () => {
    const student = await createUser(db);
    const group = await createGroup(db);
    const first = await db.enrollment.create({
      data: { studentId: student.id, groupId: group.id },
    });

    const err = await db.enrollment
      .create({ data: { studentId: student.id, groupId: group.id } })
      .catch((e: unknown) => e);
    expect(isUniqueViolation(err, 'enrollments_one_active_uq')).toBe(true);

    await db.enrollment.update({
      where: { id: first.id },
      data: { status: 'REMOVED', removedAt: new Date() },
    });
    await db.enrollment.create({ data: { studentId: student.id, groupId: group.id } });
    expect(await db.enrollment.count({ where: { studentId: student.id } })).toBe(2);
  });

  it('records when an enrollment was removed', async () => {
    const student = await createUser(db);
    const group = await createGroup(db);
    await rejectsWith(
      db.enrollment.create({
        data: { studentId: student.id, groupId: group.id, status: 'REMOVED' },
      }),
      /enrollments_removed_ck/,
    );
  });

  it('allows one active assignment per instructor and group', async () => {
    const instructor = await createUser(db, { roles: ['INSTRUCTOR'] });
    const group = await createGroup(db);
    await db.instructorAssignment.create({
      data: { instructorId: instructor.id, groupId: group.id },
    });
    const err = await db.instructorAssignment
      .create({ data: { instructorId: instructor.id, groupId: group.id } })
      .catch((e: unknown) => e);
    expect(isUniqueViolation(err, 'instructor_assignments_one_active_uq')).toBe(true);
  });
});

describe('meetings', () => {
  async function meetingData(overrides: Record<string, unknown> = {}) {
    const host = await createUser(db, { roles: ['INSTRUCTOR'] });
    const group = await createGroup(db);
    return {
      title: 'Road signs',
      groupId: group.id,
      hostId: host.id,
      createdById: host.id,
      type: 'SCHEDULED' as const,
      status: 'SCHEDULED' as const,
      startsAt: new Date('2027-03-30T17:30:00Z'),
      endsAt: new Date('2027-03-30T19:00:00Z'),
      ...overrides,
    };
  }

  it('requires ends_at after starts_at', async () => {
    const data = await meetingData({ endsAt: new Date('2027-03-30T17:30:00Z') });
    await rejectsWith(db.meeting.create({ data }), /meetings_schedule_ck/);
  });

  it('keeps status and its timestamps consistent', async () => {
    await rejectsWith(
      db.meeting.create({ data: await meetingData({ status: 'CANCELLED' }) }),
      /meetings_cancelled_ck/,
    );
    await rejectsWith(
      db.meeting.create({ data: await meetingData({ status: 'LIVE' }) }),
      /meetings_started_ck/,
    );
    await rejectsWith(
      db.meeting.create({ data: await meetingData({ capacity: 0 }) }),
      /meetings_capacity_ck/,
    );
  });
});

describe('attendance', () => {
  it('stores each provider event once (webhook deduplication)', async () => {
    const event = {
      providerEventId: 'EV_abc123',
      eventType: 'participant_joined',
      occurredAt: new Date(),
    };
    await db.attendanceEvent.create({ data: event });
    const err = await db.attendanceEvent.create({ data: event }).catch((e: unknown) => e);
    expect(isUniqueViolation(err, 'attendance_events_provider_event_uq')).toBe(true);
  });
});

describe('audit and security history is append-only', () => {
  it('rejects updates and deletes of audit rows', async () => {
    const row = await db.auditLog.create({
      data: { action: 'user.created', targetType: 'user', targetId: 'x' },
    });
    await rejectsWith(
      db.auditLog.update({ where: { id: row.id }, data: { action: 'tampered' } }),
      /append-only/,
    );
    await rejectsWith(db.auditLog.delete({ where: { id: row.id } }), /append-only/);
    expect(await db.auditLog.count()).toBe(1);
  });

  it('lets a retention job delete only after opting in for its own transaction', async () => {
    await db.auditLog.create({ data: { action: 'user.created', targetType: 'user' } });
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL musa.retention_purge = 'on'`;
      await tx.auditLog.deleteMany({});
    });
    expect(await db.auditLog.count()).toBe(0);
    // The opt-in ended with that transaction.
    await db.auditLog.create({ data: { action: 'user.created', targetType: 'user' } });
    await rejectsWith(db.auditLog.deleteMany({}), /append-only/);
  });

  it('rejects updates of security events', async () => {
    const row = await db.securityEvent.create({
      data: { type: 'refresh_token.reuse', severity: 'CRITICAL' },
    });
    await rejectsWith(
      db.securityEvent.update({ where: { id: row.id }, data: { severity: 'INFO' } }),
      /append-only/,
    );
  });
});
