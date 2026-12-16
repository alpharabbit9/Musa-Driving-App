import { randomInt } from 'node:crypto';
import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction, type DbClient } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import type { ObjectStorage } from '../../infrastructure/storage/object-storage.js';
import {
  AuditAction,
  AuditTarget,
  writeAuditLog,
  type AuditActor,
} from '../../shared/audit/audit-log.js';
import { NotFoundError, UnprocessableError } from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { sortRoles } from '../auth/me.js';
import { setAccountStatus } from '../users/account-status.js';
import type { AccessChanged } from '../meetings/room-guard.js';
import type { AdminActor } from './admin-users.service.js';

/**
 * UK GDPR basics for admins (plan.md Phase 8):
 *
 * - **Export**: everything the platform holds about one person, as JSON (a subject access
 *   request). Tokens, code hashes and hashed IP addresses are never included.
 * - **Erasure**: for a deactivated or rejected account, removes the name, phone number,
 *   status reason, devices, sessions, push tokens, notifications and profile photo, ends group
 *   membership, and clears the name and typed reasons from the activity log. The row
 *   stays, with `erased_at` set and an unusable placeholder number, so classes, enrolments and
 *   the audit log keep pointing at an anonymous account. The person can register again with
 *   their number as a new account. Rejected applicants are erased automatically by the daily
 *   cleanup after the retention period in platform settings.
 *
 * - **Own account**: a student (or an applicant) can delete their account in the app, which
 *   deactivates and erases it at once. Apple and Google both require this of apps people can
 *   register in. Staff accounts are made by an admin and closed by an admin.
 *
 * All write an audit row without personal data.
 */

/** Placeholder numbers for erased accounts: +999 is not assigned to any country (ITU-T E.164). */
export const ERASED_PHONE_PREFIX = '+999';

export interface ErasureResult {
  /** Profile photo objects to delete from storage once the transaction commits. */
  storageKeys: string[];
}

/**
 * Erases one account's personal data inside `tx`. The caller checks that the account may be
 * erased and deletes `storageKeys` from storage after commit.
 */
export async function erasePersonalData(
  tx: DbClient,
  userId: string,
  actor: AuditActor,
  now: Date,
  requestId?: string,
): Promise<ErasureResult> {
  const files = await tx.file.findMany({
    where: { ownerId: userId },
    select: { storageKey: true, status: true },
  });

  // Unique per account, and fails the E.164 country lookup everywhere (+999).
  let placeholder = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    placeholder = `${ERASED_PHONE_PREFIX}${randomInt(10 ** 9, 10 ** 10).toString()}`;
    const taken = await tx.user.findUnique({ where: { phoneE164: placeholder } });
    if (!taken) break;
  }

  await tx.user.update({
    where: { id: userId },
    data: {
      name: null,
      phoneE164: placeholder,
      statusReason: null,
      profilePhotoId: null,
      erasedAt: now,
      pushClassReminders: true,
      pushClassChanges: true,
      pushAnnouncements: true,
    },
  });
  // Notifications first: their push records go with them (cascade).
  await tx.notification.deleteMany({ where: { userId } });
  await tx.pushToken.deleteMany({ where: { userId } });
  await tx.session.deleteMany({ where: { userId } });
  await tx.device.deleteMany({ where: { userId } });
  await tx.file.deleteMany({ where: { ownerId: userId } });
  await tx.enrollment.updateMany({
    where: { studentId: userId, status: 'ACTIVE' },
    data: { status: 'REMOVED', removedAt: now },
  });
  // Free-text reasons an admin may have written about the person.
  await tx.enrollment.updateMany({
    where: { studentId: userId, removalReason: { not: null } },
    data: { removalReason: null },
  });
  await tx.meetingRestriction.updateMany({
    where: { userId, reason: { not: null } },
    data: { reason: null },
  });
  await tx.attendanceSession.updateMany({
    where: { userId, correctionReason: { not: null } },
    data: { correctionReason: null },
  });

  await redactAuditHistory(tx, userId);
  await writeAuditLog(tx, {
    actor,
    action: AuditAction.ACCOUNT_ERASED,
    target: { type: AuditTarget.USER, id: userId },
    ...(requestId ? { requestId } : {}),
  });

  return {
    storageKeys: files.filter((file) => file.status !== 'DELETED').map((f) => f.storageKey),
  };
}

/**
 * Replaces the person's name and the reasons typed about them in the activity log with
 * "[erased]". What happened, when and by whom stays. The database allows this one edit only
 * inside a transaction that opts in (migration 20261215150000_audit_erasure).
 */
async function redactAuditHistory(tx: DbClient, userId: string): Promise<void> {
  await tx.$executeRaw`SELECT set_config('musa.personal_data_erasure', 'on', true)`;
  await tx.$executeRaw`
    UPDATE audit_logs SET
      before = jsonb_set(before, '{name}', '"[erased]"', false),
      after = jsonb_set(after, '{name}', '"[erased]"', false),
      metadata = jsonb_set(metadata, '{reason}', '"[erased]"', false)
    WHERE ((target_type = ${AuditTarget.USER} AND target_id = ${userId})
        OR metadata->>'userId' = ${userId} OR metadata->>'studentId' = ${userId})
      AND (before ? 'name' OR after ? 'name' OR metadata ? 'reason')`;
  await tx.$executeRaw`SELECT set_config('musa.personal_data_erasure', 'off', true)`;
}

export class AdminPrivacyService {
  constructor(
    private readonly deps: {
      db: Database;
      logger: AppLogger;
      storage: ObjectStorage;
      now: () => Date;
      /** Takes someone who lost access out of any live class they're in. */
      accessChanged?: AccessChanged;
    },
  ) {}

  /** Everything held about one person (subject access request). */
  async exportUser(userId: string, actor: AdminActor) {
    const { db } = this.deps;
    const user = await db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        phoneE164: true,
        status: true,
        statusReason: true,
        statusChangedAt: true,
        phoneVerifiedAt: true,
        approvedAt: true,
        lastSignedInAt: true,
        createdAt: true,
        erasedAt: true,
        pushClassReminders: true,
        pushClassChanges: true,
        pushAnnouncements: true,
        roles: { select: { assignedAt: true, role: { select: { name: true } } } },
        profilePhoto: { select: { contentType: true, sizeBytes: true, createdAt: true } },
      },
    });
    if (!user) throw new NotFoundError('No account with this id.');

    const group = {
      select: { id: true, name: true },
    } as const;
    const meeting = { select: { id: true, title: true, startsAt: true } } as const;
    const [
      enrollments,
      assignments,
      hosted,
      attendance,
      attendanceTimes,
      restrictions,
      devices,
      sessions,
      notifications,
      audit,
      security,
    ] = await Promise.all([
      db.enrollment.findMany({
        where: { studentId: userId },
        select: {
          status: true,
          enrolledAt: true,
          removedAt: true,
          removalReason: true,
          group,
        },
        orderBy: { enrolledAt: 'asc' },
      }),
      db.instructorAssignment.findMany({
        where: { instructorId: userId },
        select: { status: true, assignedAt: true, removedAt: true, group },
        orderBy: { assignedAt: 'asc' },
      }),
      db.meeting.findMany({
        where: { hostId: userId },
        select: { id: true, title: true, status: true, startsAt: true, endsAt: true },
        orderBy: { startsAt: 'asc' },
      }),
      db.attendanceSummary.findMany({
        where: { userId },
        select: {
          result: true,
          percentage: true,
          thresholdPercent: true,
          attendedSeconds: true,
          meetingSeconds: true,
          needsReview: true,
          meeting,
        },
        orderBy: { meeting: { startsAt: 'asc' } },
      }),
      db.attendanceSession.findMany({
        where: { userId },
        select: {
          joinedAt: true,
          leftAt: true,
          source: true,
          needsReview: true,
          correctionReason: true,
          meeting,
        },
        orderBy: { joinedAt: 'asc' },
      }),
      db.meetingRestriction.findMany({
        where: { userId },
        select: { type: true, reason: true, createdAt: true, liftedAt: true, meeting },
        orderBy: { createdAt: 'asc' },
      }),
      db.device.findMany({
        where: { userId },
        select: {
          platform: true,
          model: true,
          osVersion: true,
          appVersion: true,
          firstSeenAt: true,
          lastSeenAt: true,
        },
      }),
      db.session.findMany({
        where: { userId },
        select: {
          scope: true,
          createdAt: true,
          expiresAt: true,
          revokedAt: true,
          revocationReason: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      db.notification.findMany({
        where: { userId },
        select: { type: true, title: true, body: true, createdAt: true, readAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      db.auditLog.findMany({
        where: { OR: [{ targetType: AuditTarget.USER, targetId: userId }, { actorId: userId }] },
        select: { action: true, actorId: true, targetType: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      db.securityEvent.findMany({
        where: { userId },
        select: { type: true, severity: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    await withTransaction(this.deps, (tx) =>
      writeAuditLog(tx, {
        actor: { userId: actor.userId },
        action: AuditAction.USER_DATA_EXPORTED,
        target: { type: AuditTarget.USER, id: userId },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      }),
    );

    return {
      exportedAt: this.deps.now(),
      notes:
        'Everything Musa Driving Theory holds about this account. Sign-in tokens, code ' +
        'hashes and hashed IP addresses are security data and are not included. Times are UTC.',
      account: {
        id: user.id,
        name: user.name,
        phoneE164: user.erasedAt ? null : user.phoneE164,
        status: user.status,
        statusReason: user.statusReason,
        statusChangedAt: user.statusChangedAt,
        phoneVerifiedAt: user.phoneVerifiedAt,
        approvedAt: user.approvedAt,
        lastSignedInAt: user.lastSignedInAt,
        createdAt: user.createdAt,
        erasedAt: user.erasedAt,
        roles: sortRoles(user.roles.map((entry) => entry.role.name)),
        pushPreferences: {
          classReminders: user.pushClassReminders,
          classChanges: user.pushClassChanges,
          announcements: user.pushAnnouncements,
        },
        profilePhoto: user.profilePhoto,
      },
      enrollments,
      instructorAssignments: assignments,
      classesHosted: hosted,
      attendance: attendance.map((row) => ({
        ...row,
        percentage: row.percentage.toNumber(),
        thresholdPercent: row.thresholdPercent?.toNumber() ?? null,
      })),
      attendanceTimes,
      classRestrictions: restrictions,
      devices,
      sessions,
      notifications,
      activity: audit.map((entry) => ({
        action: entry.action,
        by: entry.actorId === null ? 'system' : entry.actorId === userId ? 'self' : 'admin',
        createdAt: entry.createdAt,
      })),
      securityEvents: security,
    };
  }

  /** Erases a deactivated or rejected account's personal data (see the class comment). */
  async eraseUser(userId: string, actor: AdminActor): Promise<{ erased: boolean }> {
    if (userId === actor.userId) {
      throw new UnprocessableError(
        "You can't erase your own account.",
        ErrorCode.ERASE_NOT_ALLOWED,
      );
    }
    const result = await withTransaction(this.deps, async (tx) => {
      // Locks the row: a concurrent reactivation can't slip in between check and erase.
      const rows = await tx.$queryRaw<{ status: string; erased_at: Date | null }[]>`
        SELECT status, erased_at FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const row = rows[0];
      if (!row) throw new NotFoundError('No account with this id.');
      if (row.erased_at) return null;
      if (row.status !== 'DEACTIVATED' && row.status !== 'REJECTED') {
        throw new UnprocessableError(
          'Deactivate the account first. Only deactivated or rejected accounts can be erased.',
          ErrorCode.ERASE_NOT_ALLOWED,
          { status: row.status },
        );
      }
      return erasePersonalData(
        tx,
        userId,
        { userId: actor.userId },
        this.deps.now(),
        actor.requestId,
      );
    });
    if (!result) return { erased: false };
    await deleteStoredFiles(this.deps, result.storageKeys);
    return { erased: true };
  }

  /** A student or applicant deletes their own account: deactivated and erased in one step. */
  async deleteOwnAccount(userId: string, requestId?: string): Promise<void> {
    const { storageKeys } = await withTransaction(this.deps, async (tx) => {
      const now = this.deps.now();
      const actor = { userId };
      const trace = requestId ? { requestId } : {};
      // Locks the account first, so a role given at the same moment can't slip past the check.
      await setAccountStatus(tx, {
        userId,
        status: 'DEACTIVATED',
        from: ['ACTIVE', 'PENDING_APPROVAL'],
        actor,
        now,
        ...trace,
      });
      const staff = await tx.userRole.count({
        where: { userId, role: { name: { not: 'STUDENT' } } },
      });
      if (staff > 0) {
        throw new UnprocessableError(
          'Instructor and admin accounts are closed by the school. Ask an admin.',
          ErrorCode.ERASE_NOT_ALLOWED,
        );
      }
      return erasePersonalData(tx, userId, actor, now, requestId);
    });
    await deleteStoredFiles(this.deps, storageKeys);
    await this.deps.accessChanged?.(userId);
  }
}

/** Best effort: objects left behind are only reachable by key, which is gone from the database. */
export async function deleteStoredFiles(
  deps: { storage: ObjectStorage; logger: AppLogger },
  keys: string[],
): Promise<void> {
  if (deps.storage.name === 'none') return;
  for (const key of keys) {
    try {
      await deps.storage.delete(key);
    } catch (err) {
      deps.logger.warn({ err }, 'Could not delete an erased account’s file');
    }
  }
}
