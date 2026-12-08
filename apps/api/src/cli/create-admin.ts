import type { Database } from '../infrastructure/database/prisma.js';
import { withTransaction } from '../infrastructure/database/transaction.js';
import type { AppLogger } from '../infrastructure/logger/logger.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../shared/audit/audit-log.js';
import { normalizePhone } from '../shared/phone/phone.js';

/**
 * Creates the first admin (plan.md A1). After that, admins create instructors and other
 * admins in the app (Phase 4). Safe to re-run: an existing admin is left unchanged.
 */

export interface CreateAdminInput {
  phone: string;
  name: string;
  /** Add the ADMIN role to an existing ACTIVE account instead of refusing. */
  promote: boolean;
  /** Accept Ofcom drama numbers (+44 7700 900xxx). Never in production. */
  allowFictionalPhone: boolean;
}

export type CreateAdminResult =
  | { outcome: 'created'; userId: string }
  | { outcome: 'promoted'; userId: string }
  | { outcome: 'already_admin'; userId: string };

export class CreateAdminError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CreateAdminError';
  }
}

const SYSTEM_ACTOR = { system: 'cli:admin:create' } as const;

export async function createAdmin(
  deps: { db: Database; logger: AppLogger },
  input: CreateAdminInput,
): Promise<CreateAdminResult> {
  const phone = normalizePhone(input.phone, { allowFictional: input.allowFictionalPhone });
  if (!phone.ok) {
    throw new CreateAdminError(
      'That phone number is not valid. Use a UK number (07… or +44…) or include the country code.',
    );
  }
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) {
    throw new CreateAdminError('Give a name between 2 and 120 characters.');
  }

  return withTransaction(
    deps,
    async (tx) => {
      const adminRole = await tx.role.findUnique({ where: { name: 'ADMIN' } });
      if (!adminRole) {
        throw new CreateAdminError('The ADMIN role is missing. Run the database migrations first.');
      }

      const existing = await tx.user.findUnique({
        where: { phoneE164: phone.e164 },
        select: { id: true, status: true, roles: { select: { roleId: true } } },
      });

      if (!existing) {
        const user = await tx.user.create({
          data: {
            phoneE164: phone.e164,
            name,
            status: 'ACTIVE',
            // Phone ownership is proven at the first OTP sign-in (plan.md Phase 4).
            roles: { create: { roleId: adminRole.id } },
          },
          select: { id: true, name: true, status: true },
        });
        await writeAuditLog(tx, {
          actor: SYSTEM_ACTOR,
          action: AuditAction.USER_CREATED,
          target: { type: AuditTarget.USER, id: user.id },
          after: { ...user, roles: ['ADMIN'] },
        });
        return { outcome: 'created', userId: user.id };
      }

      if (existing.roles.some((role) => role.roleId === adminRole.id)) {
        return { outcome: 'already_admin', userId: existing.id };
      }
      if (!input.promote) {
        throw new CreateAdminError(
          'An account with this phone number already exists. Re-run with --promote to make it an admin.',
        );
      }
      if (existing.status !== 'ACTIVE') {
        throw new CreateAdminError(
          `That account is ${existing.status}. Only an ACTIVE account can be made an admin.`,
        );
      }

      await tx.userRole.create({ data: { userId: existing.id, roleId: adminRole.id } });
      await writeAuditLog(tx, {
        actor: SYSTEM_ACTOR,
        action: AuditAction.ROLE_ASSIGNED,
        target: { type: AuditTarget.USER, id: existing.id },
        after: { role: 'ADMIN' },
      });
      return { outcome: 'promoted', userId: existing.id };
    },
    { isolationLevel: 'Serializable' },
  );
}

/** For terminal output: "+44•••••••123". */
export function maskPhone(e164: string): string {
  return `${e164.slice(0, 3)}${'•'.repeat(Math.max(0, e164.length - 6))}${e164.slice(-3)}`;
}
