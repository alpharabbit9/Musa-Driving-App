import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CreateAdminError, createAdmin, maskPhone } from '../../src/cli/create-admin.js';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { connectTestDb, createUser, resetDatabase } from '../helpers/db.js';
import { silentLogger } from '../helpers/test-app.js';

let db: Database;
const input = {
  phone: '07700 900001',
  name: '  Alex   Morgan ',
  promote: false,
  allowFictionalPhone: true,
};

beforeAll(() => {
  db = connectTestDb();
});
afterAll(async () => {
  await db.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(db);
});

async function rolesOf(userId: string) {
  const rows = await db.userRole.findMany({ where: { userId }, include: { role: true } });
  return rows.map((row) => row.role.name).sort();
}

describe('admin:create (plan.md A1)', () => {
  it('creates an ACTIVE admin with a normalised phone and an audit row', async () => {
    const result = await createAdmin({ db, logger: silentLogger }, input);
    expect(result.outcome).toBe('created');

    const user = await db.user.findUniqueOrThrow({ where: { id: result.userId } });
    expect(user).toMatchObject({
      phoneE164: '+447700900001',
      name: 'Alex Morgan',
      status: 'ACTIVE',
      phoneVerifiedAt: null,
    });
    expect(await rolesOf(user.id)).toEqual(['ADMIN']);

    const audit = await db.auditLog.findFirstOrThrow();
    expect(audit).toMatchObject({
      actorId: null,
      action: 'user.created',
      targetId: user.id,
      metadata: { systemActor: 'cli:admin:create' },
    });
    expect(JSON.stringify(audit)).not.toContain('447700900001');
  });

  it('is safe to re-run', async () => {
    const first = await createAdmin({ db, logger: silentLogger }, input);
    const second = await createAdmin({ db, logger: silentLogger }, input);
    expect(second).toEqual({ outcome: 'already_admin', userId: first.userId });
    expect(await db.user.count()).toBe(1);
    expect(await db.auditLog.count()).toBe(1);
  });

  it('refuses an existing non-admin unless --promote, and promotes only ACTIVE accounts', async () => {
    const instructor = await createUser(db, { roles: ['INSTRUCTOR'], phone: '+447700900002' });
    const pending = await createUser(db, { status: 'PENDING_APPROVAL', phone: '+447700900003' });

    await expect(
      createAdmin({ db, logger: silentLogger }, { ...input, phone: '+447700900002' }),
    ).rejects.toThrow(/--promote/);

    const promoted = await createAdmin(
      { db, logger: silentLogger },
      { ...input, phone: '+447700900002', promote: true },
    );
    expect(promoted).toEqual({ outcome: 'promoted', userId: instructor.id });
    expect(await rolesOf(instructor.id)).toEqual(['INSTRUCTOR', 'ADMIN'].sort());

    await expect(
      createAdmin(
        { db, logger: silentLogger },
        { ...input, phone: '+447700900003', promote: true },
      ),
    ).rejects.toThrow(/PENDING_APPROVAL/);
    expect(await rolesOf(pending.id)).toEqual(['STUDENT']);
  });

  it('rejects invalid numbers, and drama numbers in production', async () => {
    await expect(
      createAdmin({ db, logger: silentLogger }, { ...input, phone: '12345' }),
    ).rejects.toBeInstanceOf(CreateAdminError);
    await expect(
      createAdmin({ db, logger: silentLogger }, { ...input, allowFictionalPhone: false }),
    ).rejects.toBeInstanceOf(CreateAdminError);
    await expect(
      createAdmin({ db, logger: silentLogger }, { ...input, name: 'A' }),
    ).rejects.toThrow(/name/);
    expect(await db.user.count()).toBe(0);
  });

  it('masks phone numbers in terminal output', () => {
    expect(maskPhone('+447700900001')).toBe('+44•••••••001');
  });
});
