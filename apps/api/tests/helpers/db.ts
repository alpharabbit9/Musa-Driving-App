import { randomBytes } from 'node:crypto';
import type { AccountStatus, RoleName } from '../../src/generated/prisma/client.js';
import { createDatabase, type Database } from '../../src/infrastructure/database/prisma.js';

export function connectTestDb(): Database {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is not set');
  return createDatabase(url);
}

/**
 * Empties every table except `roles` (created by the migration) and Prisma's own table.
 * TRUNCATE does not fire the append-only row triggers, so audit tables can be cleared too.
 */
export async function resetDatabase(db: Database): Promise<void> {
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename NOT IN ('roles', '_prisma_migrations')`;
  if (tables.length === 0) return;
  const list = tables.map(({ tablename }) => `"public"."${tablename}"`).join(', ');
  await db.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

let counter = 0;

/** A unique Ofcom drama-range number per call. */
export function nextPhone(): string {
  counter = (counter + 1) % 1000;
  return `+447700900${counter.toString().padStart(3, '0')}`;
}

export async function createUser(
  db: Database,
  options: { roles?: RoleName[]; status?: AccountStatus; name?: string; phone?: string } = {},
) {
  const roles = options.roles ?? ['STUDENT'];
  const roleRows = await db.role.findMany({ where: { name: { in: roles } } });
  return db.user.create({
    data: {
      phoneE164: options.phone ?? nextPhone(),
      name: options.name ?? 'Test Person',
      status: options.status ?? 'ACTIVE',
      roles: { create: roleRows.map((role) => ({ roleId: role.id })) },
    },
  });
}

export async function createSession(
  db: Database,
  userId: string,
  overrides: { expiresAt?: Date; createdAt?: Date; scope?: 'FULL' | 'STATUS_ONLY' } = {},
) {
  return db.session.create({
    data: {
      userId,
      scope: overrides.scope ?? 'FULL',
      refreshTokenHash: randomBytes(32).toString('hex'),
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + 30 * 24 * 3600 * 1000),
      ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
    },
  });
}

export async function createGroup(db: Database, name = 'Group A') {
  const course = await db.course.create({ data: { name: 'Car Theory Test Preparation' } });
  return db.group.create({ data: { courseId: course.id, name } });
}
