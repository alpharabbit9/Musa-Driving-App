import type { AccountStatus, Prisma, RoleName } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  isUniqueViolation,
  withTransaction,
  type Tx,
} from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { OutboxEventType, type OutboxWriter } from '../../infrastructure/outbox/outbox.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../../shared/audit/audit-log.js';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnprocessableError,
} from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { findPage, type Page } from '../../shared/http/pagination.js';
import { maskPhone, normalizePhone } from '../../shared/phone/phone.js';
import { sortRoles } from '../auth/me.js';
import { keepOneSession } from '../auth/session-revocation.js';
import { isStaff } from '../auth/session.service.js';
import { lockUser, setAccountStatus } from '../users/account-status.js';
import type {
  CreateUserBody,
  RegistrationsQuery,
  UpdateUserBody,
  UsersQuery,
} from './admin.schemas.js';
import {
  toUserDetailView,
  toUserView,
  userDetailSelect,
  userSelect,
  type AdminUserDetailView,
  type AdminUserView,
} from './admin-views.js';
import type { ProfilePhotoService } from '../users/profile-photo.service.js';
import type { AccessChanged } from '../meetings/room-guard.js';

/**
 * Admin account management (plan.md Phase 4): the registration queue, user records, account
 * status and roles. Every change writes an audit row in the same transaction; approval,
 * rejection and suspension also write an outbox event for the notification worker.
 *
 * Two safeguards keep the platform manageable:
 * - an admin can't suspend or deactivate themselves or remove their own ADMIN role
 *   (SELF_ACTION_NOT_ALLOWED), and
 * - at least one ACTIVE admin always remains (LAST_ADMIN). Changes that could remove an admin
 *   take a lock on the ADMIN role row first, so two admins removing each other at the same
 *   moment are applied one after the other and the second is refused.
 */

/** The signed-in admin making the request. */
export interface AdminActor {
  userId: string;
  sessionId: string;
  requestId?: string;
}

export interface AdminUserAction {
  changed: boolean;
  user: AdminUserDetailView;
}

export interface AdminUsersDeps {
  db: Database;
  logger: AppLogger;
  outbox: OutboxWriter;
  settings: { allowFictionalPhones: boolean };
  /** Takes someone who lost access out of any live class they're in. */
  accessChanged?: AccessChanged;
  /** Adds photo links. Absent without file storage. */
  photos?: Pick<ProfilePhotoService, 'attach'>;
  now?: () => Date;
}

const PHONE_INDEX = 'users_phone_e164_uq';

interface StatusChange {
  status: AccountStatus;
  from: readonly AccountStatus[];
  reason?: string | undefined;
  event?: OutboxEventType;
  /** Could leave the platform without an active admin. */
  removesAccess: boolean;
}

export class AdminUsersService {
  private readonly now: () => Date;

  constructor(private readonly deps: AdminUsersDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  // Reading ---------------------------------------------------------------------------------

  async listUsers(query: UsersQuery): Promise<Page<AdminUserView>> {
    const now = this.now();
    const where = usersWhere(query);
    const orderBy = usersOrderBy(query.sort);
    return findPage(query, where, {
      count: (w) => this.deps.db.user.count({ where: w }),
      find: async (w, skip, take) =>
        this.withPhotos(
          (
            await this.deps.db.user.findMany({
              where: w,
              select: userSelect(now),
              orderBy,
              skip,
              take,
            })
          ).map(toUserView),
        ),
    });
  }

  /** The review queue: oldest application first. Past rejections: newest first. */
  async listRegistrations(query: RegistrationsQuery): Promise<Page<AdminUserView>> {
    const now = this.now();
    const direction = query.status === 'PENDING_APPROVAL' ? 'asc' : 'desc';
    const orderBy: Prisma.UserOrderByWithRelationInput[] =
      query.status === 'PENDING_APPROVAL'
        ? [{ createdAt: direction }, { id: 'asc' }]
        : [{ statusChangedAt: direction }, { id: 'asc' }];
    return findPage(query, { status: query.status } satisfies Prisma.UserWhereInput, {
      count: (w) => this.deps.db.user.count({ where: w }),
      find: async (w, skip, take) =>
        this.withPhotos(
          (
            await this.deps.db.user.findMany({
              where: w,
              select: userSelect(now),
              orderBy,
              skip,
              take,
            })
          ).map(toUserView),
        ),
    });
  }

  async getUser(userId: string): Promise<AdminUserDetailView> {
    const now = this.now();
    const row = await this.deps.db.user.findUnique({
      where: { id: userId },
      select: userDetailSelect(now),
    });
    if (!row) throw new NotFoundError('No account with this id.');
    const view = toUserDetailView(row, now);
    await this.deps.photos?.attach([view]);
    return view;
  }

  private async withPhotos(users: AdminUserView[]): Promise<AdminUserView[]> {
    await this.deps.photos?.attach(users);
    return users;
  }

  // Registrations ---------------------------------------------------------------------------

  approve(userId: string, actor: AdminActor): Promise<AdminUserAction> {
    return this.changeStatus(userId, actor, {
      status: 'ACTIVE',
      from: ['PENDING_APPROVAL', 'REJECTED'],
      event: OutboxEventType.ACCOUNT_APPROVED,
      removesAccess: false,
    });
  }

  reject(userId: string, reason: string, actor: AdminActor): Promise<AdminUserAction> {
    return this.changeStatus(userId, actor, {
      status: 'REJECTED',
      from: ['PENDING_APPROVAL'],
      reason,
      event: OutboxEventType.ACCOUNT_REJECTED,
      removesAccess: false,
    });
  }

  // Account status --------------------------------------------------------------------------

  suspend(userId: string, reason: string | undefined, actor: AdminActor): Promise<AdminUserAction> {
    return this.changeStatus(userId, actor, {
      status: 'SUSPENDED',
      from: ['ACTIVE'],
      reason,
      event: OutboxEventType.ACCOUNT_SUSPENDED,
      removesAccess: true,
    });
  }

  reactivate(userId: string, actor: AdminActor): Promise<AdminUserAction> {
    return this.changeStatus(userId, actor, {
      status: 'ACTIVE',
      from: ['SUSPENDED', 'DEACTIVATED'],
      removesAccess: false,
    });
  }

  deactivate(
    userId: string,
    reason: string | undefined,
    actor: AdminActor,
  ): Promise<AdminUserAction> {
    return this.changeStatus(userId, actor, {
      status: 'DEACTIVATED',
      from: ['ACTIVE', 'SUSPENDED'],
      reason,
      removesAccess: true,
    });
  }

  private async changeStatus(
    userId: string,
    actor: AdminActor,
    change: StatusChange,
  ): Promise<AdminUserAction> {
    if (change.removesAccess && userId === actor.userId) {
      throw selfActionError("You can't suspend or deactivate your own account.");
    }
    const result = await withTransaction(this.deps, async (tx, ctx) => {
      if (change.removesAccess) await lockAdminRole(tx);
      const outcome = await setAccountStatus(tx, {
        userId,
        status: change.status,
        from: change.from,
        reason: change.reason ?? null,
        actor: { userId: actor.userId },
        now: this.now(),
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      });
      if (!outcome.changed) return outcome;
      if (change.removesAccess) await assertAnAdminRemains(tx);
      if (change.event) {
        await this.deps.outbox.write(tx, ctx, {
          type: change.event,
          aggregateType: AuditTarget.USER,
          aggregateId: userId,
          payload: { userId },
        });
      }
      return outcome;
    });
    if (result.changed && change.removesAccess) await this.deps.accessChanged?.(userId);
    return { changed: result.changed, user: await this.getUser(userId) };
  }

  // Creating and editing --------------------------------------------------------------------

  async createUser(input: CreateUserBody, actor: AdminActor): Promise<AdminUserDetailView> {
    const phoneE164 = this.parsePhone(input.phone);
    const roles = sortRoles(input.roles);
    const now = this.now();
    try {
      const userId = await withTransaction(this.deps, async (tx) => {
        await assertPhoneFree(tx, phoneE164);
        const roleRows = await tx.role.findMany({
          where: { name: { in: roles } },
          select: { id: true },
        });
        const user = await tx.user.create({
          data: {
            phoneE164,
            name: input.name,
            // Created by an admin, so no approval step. The phone number is proven at the
            // person's first sign-in (phone_verified_at stays null until then).
            status: 'ACTIVE',
            statusChangedAt: now,
            createdById: actor.userId,
            createdAt: now,
            roles: {
              create: roleRows.map((role) => ({
                roleId: role.id,
                assignedById: actor.userId,
                assignedAt: now,
              })),
            },
          },
          select: { id: true },
        });
        await writeAuditLog(tx, {
          actor: { userId: actor.userId },
          action: AuditAction.USER_CREATED,
          target: { type: AuditTarget.USER, id: user.id },
          after: { name: input.name, status: 'ACTIVE', roles },
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        });
        return user.id;
      });
      return await this.getUser(userId);
    } catch (err) {
      throw phoneTakenOr(err);
    }
  }

  async updateUser(
    userId: string,
    changes: UpdateUserBody,
    actor: AdminActor,
  ): Promise<AdminUserDetailView> {
    const phoneE164 = changes.phone === undefined ? undefined : this.parsePhone(changes.phone);
    try {
      await withTransaction(this.deps, async (tx) => {
        if (!(await lockUser(tx, userId))) throw new NotFoundError('No account with this id.');
        const before = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { name: true, phoneE164: true },
        });
        const nameChanged = changes.name !== undefined && changes.name !== before.name;
        const phoneChanged = phoneE164 !== undefined && phoneE164 !== before.phoneE164;
        if (!nameChanged && !phoneChanged) return;
        if (phoneChanged) await assertPhoneFree(tx, phoneE164);

        await tx.user.update({
          where: { id: userId },
          data: {
            ...(nameChanged ? { name: changes.name } : {}),
            // A new number has to be proven again at the next sign-in.
            ...(phoneChanged ? { phoneE164, phoneVerifiedAt: null } : {}),
          },
        });
        await writeAuditLog(tx, {
          actor: { userId: actor.userId },
          action: AuditAction.USER_UPDATED,
          target: { type: AuditTarget.USER, id: userId },
          // Phone numbers are personal data: the audit trail keeps only a masked form.
          before: {
            ...(nameChanged ? { name: before.name } : {}),
            ...(phoneChanged ? { phone: maskPhone(before.phoneE164) } : {}),
          },
          after: {
            ...(nameChanged ? { name: changes.name } : {}),
            ...(phoneChanged ? { phone: maskPhone(phoneE164) } : {}),
          },
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        });
      });
    } catch (err) {
      throw phoneTakenOr(err);
    }
    return this.getUser(userId);
  }

  // Roles -----------------------------------------------------------------------------------

  async assignRole(userId: string, role: RoleName, actor: AdminActor): Promise<AdminUserAction> {
    const changed = await withTransaction(this.deps, async (tx) => {
      if (!(await lockUser(tx, userId))) throw new NotFoundError('No account with this id.');
      const current = await currentRoles(tx, userId);
      if (current.some((entry) => entry.name === role)) return false;

      const roleRow = await tx.role.findUniqueOrThrow({ where: { name: role } });
      await tx.userRole.create({
        data: { userId, roleId: roleRow.id, assignedById: actor.userId, assignedAt: this.now() },
      });
      await writeAuditLog(tx, {
        actor: { userId: actor.userId },
        action: AuditAction.ROLE_ASSIGNED,
        target: { type: AuditTarget.USER, id: userId },
        before: { roles: sortRoles(current.map((entry) => entry.name)) },
        after: { roles: sortRoles([...current.map((entry) => entry.name), role]) },
        metadata: { role },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      });
      return true;
    });
    return { changed, user: await this.getUser(userId) };
  }

  async removeRole(userId: string, role: RoleName, actor: AdminActor): Promise<AdminUserAction> {
    if (role === 'ADMIN' && userId === actor.userId) {
      throw selfActionError("You can't remove your own admin role.");
    }
    const changed = await withTransaction(this.deps, async (tx) => {
      if (role === 'ADMIN') await lockAdminRole(tx);
      if (!(await lockUser(tx, userId))) throw new NotFoundError('No account with this id.');
      const current = await currentRoles(tx, userId);
      const entry = current.find((item) => item.name === role);
      if (!entry) return false;
      if (current.length === 1) {
        throw new UnprocessableError(
          'Everyone needs at least one role. Add the new role first, then remove this one.',
        );
      }

      await tx.userRole.delete({ where: { userId_roleId: { userId, roleId: entry.roleId } } });
      if (role === 'ADMIN') await assertAnAdminRemains(tx);
      const remaining = current.filter((item) => item.name !== role).map((item) => item.name);
      if (!isStaff(remaining)) await keepOneSession(tx, userId, this.now());
      await writeAuditLog(tx, {
        actor: { userId: actor.userId },
        action: AuditAction.ROLE_REMOVED,
        target: { type: AuditTarget.USER, id: userId },
        before: { roles: sortRoles(current.map((item) => item.name)) },
        after: { roles: sortRoles(remaining) },
        metadata: { role },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      });
      return true;
    });
    if (changed) await this.deps.accessChanged?.(userId);
    return { changed, user: await this.getUser(userId) };
  }

  private parsePhone(input: string): string {
    const parsed = normalizePhone(input, {
      allowFictional: this.deps.settings.allowFictionalPhones,
    });
    if (!parsed.ok) {
      throw new AppError(
        400,
        ErrorCode.PHONE_INVALID,
        'Enter a valid mobile number. For numbers outside the UK, include the country code.',
      );
    }
    return parsed.e164;
  }
}

// Helpers -------------------------------------------------------------------------------------

function usersWhere(query: UsersQuery): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];
  if (query.status) and.push({ status: query.status });
  if (query.role) and.push({ roles: { some: { role: { name: query.role } } } });
  const q = query.q?.trim();
  if (q) {
    const or: Prisma.UserWhereInput[] = [{ name: { contains: q, mode: 'insensitive' } }];
    const digits = q.replace(/\D/g, '');
    if (digits.length >= 3) {
      or.push({ phoneE164: { contains: digits } });
      // A UK number typed the local way (07700 900123) is stored as +447700900123.
      if (digits.startsWith('0') && digits.length > 3) {
        or.push({ phoneE164: { contains: digits.slice(1) } });
      }
    }
    and.push({ OR: or });
  }
  return and.length > 0 ? { AND: and } : {};
}

function usersOrderBy(sort: UsersQuery['sort']): Prisma.UserOrderByWithRelationInput[] {
  const { field, direction } = sort;
  const primary: Prisma.UserOrderByWithRelationInput =
    field === 'name'
      ? { name: { sort: direction, nulls: 'last' } }
      : field === 'lastSignedInAt'
        ? { lastSignedInAt: { sort: direction, nulls: 'last' } }
        : field === 'createdAt'
          ? { createdAt: direction }
          : { statusChangedAt: direction };
  return [primary, { id: 'asc' }];
}

/**
 * Serialises every change that could leave the platform without an active admin. NO KEY
 * UPDATE, so assigning roles (which only needs a key-share lock for the foreign key) is not
 * blocked.
 */
async function lockAdminRole(tx: Tx): Promise<void> {
  await tx.$queryRaw`SELECT id FROM roles WHERE name = 'ADMIN' FOR NO KEY UPDATE`;
}

async function assertAnAdminRemains(tx: Tx): Promise<void> {
  const admins = await tx.user.count({
    where: { status: 'ACTIVE', roles: { some: { role: { name: 'ADMIN' } } } },
  });
  if (admins === 0) {
    throw new UnprocessableError(
      'This is the last active admin. Make someone else an admin first.',
      ErrorCode.LAST_ADMIN,
    );
  }
}

async function currentRoles(tx: Tx, userId: string): Promise<{ roleId: string; name: RoleName }[]> {
  const rows = await tx.userRole.findMany({
    where: { userId },
    select: { roleId: true, role: { select: { name: true } } },
  });
  return rows.map((row) => ({ roleId: row.roleId, name: row.role.name }));
}

async function assertPhoneFree(tx: Tx, phoneE164: string): Promise<void> {
  const existing = await tx.user.findUnique({ where: { phoneE164 }, select: { id: true } });
  if (existing) throw phoneTaken(existing.id);
}

function phoneTaken(userId?: string): ConflictError {
  return new ConflictError(
    'An account with this phone number already exists.',
    ErrorCode.ALREADY_EXISTS,
    userId ? { userId } : null,
  );
}

/** A race with another request that took the same number between the check and the write. */
function phoneTakenOr(err: unknown): unknown {
  return isUniqueViolation(err, PHONE_INDEX) ? phoneTaken() : err;
}

function selfActionError(message: string): UnprocessableError {
  return new UnprocessableError(
    `${message} Ask another admin to do it.`,
    ErrorCode.SELF_ACTION_NOT_ALLOWED,
  );
}
