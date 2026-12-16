import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../infrastructure/database/transaction.js';
import { toSafeJson, type SafeJson } from '../security/safe-json.js';

/**
 * Audit log (AUTHORIZATION §6, SECURITY §6): who did what, to which record, when, and the
 * before/after state where safe. Rows are append-only (database trigger).
 *
 * Write the audit row with the SAME transaction client as the change it describes, so the
 * history can never disagree with the data:
 *
 *   await withTransaction(deps, async (tx) => {
 *     const after = await tx.user.update(...);
 *     await writeAuditLog(tx, { actor, action: AuditAction.ACCOUNT_APPROVED, ... });
 *   });
 */

/** Stable action names. Add new ones as modules are built; never rename one. */
export const AuditAction = {
  ACCOUNT_REGISTERED: 'account.registered',
  ACCOUNT_APPROVED: 'account.approved',
  ACCOUNT_REJECTED: 'account.rejected',
  ACCOUNT_SUSPENDED: 'account.suspended',
  ACCOUNT_REACTIVATED: 'account.reactivated',
  ACCOUNT_DEACTIVATED: 'account.deactivated',
  /** UK GDPR erasure: personal data removed (plan.md Phase 8). */
  ACCOUNT_ERASED: 'account.erased',
  /** An admin downloaded everything held about a person (subject access request). */
  USER_DATA_EXPORTED: 'user.data_exported',
  USER_CREATED: 'user.created',
  USER_UPDATED: 'user.updated',
  ROLE_ASSIGNED: 'role.assigned',
  ROLE_REMOVED: 'role.removed',
  SESSION_REVOKED: 'session.revoked',
  GROUP_CREATED: 'group.created',
  GROUP_UPDATED: 'group.updated',
  GROUP_ARCHIVED: 'group.archived',
  GROUP_RESTORED: 'group.restored',
  ENROLLMENT_ADDED: 'enrollment.added',
  ENROLLMENT_REMOVED: 'enrollment.removed',
  INSTRUCTOR_ASSIGNED: 'instructor.assigned',
  INSTRUCTOR_UNASSIGNED: 'instructor.unassigned',
  MEETING_CREATED: 'meeting.created',
  MEETING_UPDATED: 'meeting.updated',
  MEETING_STARTED: 'meeting.started',
  MEETING_ENDED: 'meeting.ended',
  MEETING_CANCELLED: 'meeting.cancelled',
  MEETING_LOCKED: 'meeting.locked',
  MEETING_UNLOCKED: 'meeting.unlocked',
  /** Host controls in a live class (Phase 11); metadata.userId is the student. */
  PARTICIPANT_MUTED: 'participant.muted',
  PARTICIPANTS_ALL_MUTED: 'participant.all_muted',
  PARTICIPANT_PERMISSIONS_CHANGED: 'participant.permissions_changed',
  PARTICIPANT_REMOVED: 'participant.removed',
  PARTICIPANT_BANNED: 'participant.banned',
  PARTICIPANT_UNBANNED: 'participant.unbanned',
  JOIN_CODE_ROTATED: 'join_code.rotated',
  JOIN_CODE_REVOKED: 'join_code.revoked',
  PLATFORM_SETTING_UPDATED: 'platform_setting.updated',
  ANNOUNCEMENT_SENT: 'announcement.sent',
  ATTENDANCE_CORRECTED: 'attendance.corrected',
} as const;

export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

export const AuditTarget = {
  USER: 'user',
  SESSION: 'session',
  GROUP: 'group',
  ENROLLMENT: 'enrollment',
  INSTRUCTOR_ASSIGNMENT: 'instructor_assignment',
  MEETING: 'meeting',
  JOIN_CODE: 'join_code',
  PLATFORM_SETTING: 'platform_setting',
  ANNOUNCEMENT: 'announcement',
  ATTENDANCE_SESSION: 'attendance_session',
} as const;

export type AuditTarget = (typeof AuditTarget)[keyof typeof AuditTarget];

/** A signed-in user, or a named system process (worker job, CLI) with no user behind it. */
export type AuditActor = { userId: string } | { system: string };

export interface AuditEntry {
  actor: AuditActor;
  action: AuditAction;
  target: { type: AuditTarget; id?: string };
  /** State before the change. Secret-bearing fields are redacted automatically. */
  before?: object;
  /** State after the change. Secret-bearing fields are redacted automatically. */
  after?: object;
  /** Extra context, e.g. `{ reason }`. Never put phone numbers or codes here. */
  metadata?: object;
  requestId?: string;
}

function toJsonColumn(value: object | undefined): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  // toSafeJson returns plain JSON; null cannot occur for an object input.
  return toSafeJson(value) as Prisma.InputJsonValue;
}

export async function writeAuditLog(client: DbClient, entry: AuditEntry): Promise<void> {
  const metadata: Record<string, unknown> = { ...entry.metadata };
  if ('system' in entry.actor) metadata['systemActor'] = entry.actor.system;

  await client.auditLog.create({
    data: {
      actorId: 'userId' in entry.actor ? entry.actor.userId : null,
      action: entry.action,
      targetType: entry.target.type,
      targetId: entry.target.id ?? null,
      before: toJsonColumn(entry.before),
      after: toJsonColumn(entry.after),
      metadata: toJsonColumn(Object.keys(metadata).length > 0 ? metadata : undefined),
      requestId: entry.requestId ?? null,
    },
  });
}

/**
 * For an update: keeps only the fields that changed, so audit rows stay small and do not
 * repeat unrelated personal data. Compares by JSON value (dates included).
 */
export function changedFields<T extends object>(
  before: T,
  after: T,
  fields: readonly (keyof T & string)[],
): { before: Partial<T>; after: Partial<T> } {
  const result = { before: {} as Partial<T>, after: {} as Partial<T> };
  for (const field of fields) {
    const was: SafeJson | undefined = toSafeJson(before[field]);
    const now: SafeJson | undefined = toSafeJson(after[field]);
    if (JSON.stringify(was) !== JSON.stringify(now)) {
      result.before[field] = before[field];
      result.after[field] = after[field];
    }
  }
  return result;
}
