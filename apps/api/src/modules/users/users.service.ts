import { z } from 'zod';
import type { AccountStatus, RoleName } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import {
  AuditAction,
  AuditTarget,
  changedFields,
  writeAuditLog,
} from '../../shared/audit/audit-log.js';
import { NotFoundError, UnprocessableError } from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { sortRoles } from '../auth/me.js';
import type { ProfilePhotoService } from './profile-photo.service.js';

/**
 * A person's name as they want it shown. Letters from any script (testers in Bangladesh),
 * spaces, hyphens, apostrophes and full stops; extra spaces are collapsed.
 */
export const personNameSchema = z
  .string()
  // Phone keyboards type curly apostrophes (O’Brien); store the plain one.
  .transform((value) => value.trim().replace(/\s+/g, ' ').replace(/[‘’]/g, "'"))
  .pipe(
    z
      .string()
      .min(2, 'Enter your full name.')
      .max(100, 'Use 100 characters or fewer.')
      .regex(
        /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u,
        'Use letters, spaces, hyphens and apostrophes only.',
      ),
  );

export interface ProfileView {
  id: string;
  name: string | null;
  phoneE164: string;
  status: AccountStatus;
  roles: RoleName[];
  createdAt: Date;
  approvedAt: Date | null;
  /** Signed read URL for the profile photo, valid for an hour; null without a photo. */
  photoUrl: string | null;
}

export interface RegistrationStatusView {
  status: AccountStatus;
  name: string | null;
  /** When the person first verified their number (registration). */
  submittedAt: Date;
  /** The admin's reason, for a rejected, suspended or deactivated account. */
  reason: string | null;
}

const profileSelect = {
  id: true,
  name: true,
  phoneE164: true,
  status: true,
  createdAt: true,
  approvedAt: true,
  roles: { select: { role: { select: { name: true } } } },
  profilePhoto: { select: { storageKey: true } },
} as const;

export class UsersService {
  constructor(
    private readonly deps: { db: Database; logger: AppLogger; photos?: ProfilePhotoService },
  ) {}

  private async toProfile(user: ProfileRow): Promise<ProfileView> {
    return toProfile(
      user,
      (await this.deps.photos?.readUrl(user.profilePhoto?.storageKey)) ?? null,
    );
  }

  async getProfile(userId: string): Promise<ProfileView> {
    const user = await this.deps.db.user.findUnique({
      where: { id: userId },
      select: profileSelect,
    });
    if (!user) throw new NotFoundError();
    return this.toProfile(user);
  }

  /** PATCH /users/me: only the name for now (a profile photo comes with file uploads). */
  async updateProfile(
    userId: string,
    changes: { name?: string | undefined },
    requestId?: string,
  ): Promise<ProfileView> {
    return withTransaction(this.deps, async (tx) => {
      const before = await tx.user.findUnique({ where: { id: userId }, select: profileSelect });
      if (!before) throw new NotFoundError();
      if (changes.name === undefined || changes.name === before.name) return before;

      const after = await tx.user.update({
        where: { id: userId },
        data: { name: changes.name },
        select: profileSelect,
      });
      const diff = changedFields(before, after, ['name']);
      await writeAuditLog(tx, {
        actor: { userId },
        action: AuditAction.USER_UPDATED,
        target: { type: AuditTarget.USER, id: userId },
        before: diff.before,
        after: diff.after,
        metadata: { self: true },
        ...(requestId ? { requestId } : {}),
      });
      return after;
    }).then((row) => this.toProfile(row));
  }

  async getRegistrationStatus(userId: string): Promise<RegistrationStatusView> {
    const user = await this.deps.db.user.findUnique({
      where: { id: userId },
      select: { status: true, name: true, createdAt: true, statusReason: true },
    });
    if (!user) throw new NotFoundError();
    return toRegistrationStatus(user);
  }

  /** The name an applicant gives after verifying their number, while they wait for approval. */
  async setRegistrationName(
    userId: string,
    name: string,
    requestId?: string,
  ): Promise<RegistrationStatusView> {
    return withTransaction(this.deps, async (tx) => {
      const before = await tx.user.findUnique({
        where: { id: userId },
        select: { status: true, name: true, createdAt: true, statusReason: true },
      });
      if (!before) throw new NotFoundError();
      if (before.status !== 'PENDING_APPROVAL') {
        throw new UnprocessableError(
          'Your registration has already been reviewed. Edit your name from your profile.',
          ErrorCode.INVALID_STATE_TRANSITION,
        );
      }
      if (before.name === name) return toRegistrationStatus(before);

      const after = await tx.user.update({
        where: { id: userId },
        data: { name },
        select: { status: true, name: true, createdAt: true, statusReason: true },
      });
      await writeAuditLog(tx, {
        actor: { userId },
        action: AuditAction.USER_UPDATED,
        target: { type: AuditTarget.USER, id: userId },
        before: { name: before.name },
        after: { name: after.name },
        metadata: { self: true, registration: true },
        ...(requestId ? { requestId } : {}),
      });
      return toRegistrationStatus(after);
    });
  }
}

interface ProfileRow {
  id: string;
  name: string | null;
  phoneE164: string;
  status: AccountStatus;
  createdAt: Date;
  approvedAt: Date | null;
  roles: { role: { name: RoleName } }[];
  profilePhoto: { storageKey: string } | null;
}

function toProfile(user: ProfileRow, photoUrl: string | null): ProfileView {
  return {
    id: user.id,
    name: user.name,
    phoneE164: user.phoneE164,
    status: user.status,
    roles: sortRoles(user.roles.map((entry) => entry.role.name)),
    createdAt: user.createdAt,
    approvedAt: user.approvedAt,
    photoUrl,
  };
}

function toRegistrationStatus(user: {
  status: AccountStatus;
  name: string | null;
  createdAt: Date;
  statusReason: string | null;
}): RegistrationStatusView {
  return {
    status: user.status,
    name: user.name,
    submittedAt: user.createdAt,
    reason:
      user.status === 'ACTIVE' || user.status === 'PENDING_APPROVAL' ? null : user.statusReason,
  };
}
