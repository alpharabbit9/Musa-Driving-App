import type { AccountStatus } from '../../generated/prisma/client.js';
import type { Tx } from '../../infrastructure/database/transaction.js';
import {
  AuditAction,
  AuditTarget,
  writeAuditLog,
  type AuditActor,
} from '../../shared/audit/audit-log.js';
import { NotFoundError, UnprocessableError } from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { revokeUserSessions } from '../auth/session-revocation.js';
import { revocationReasonFor } from '../auth/session.service.js';

/**
 * Changing an account's status, with its session consequences (ADR-002, plan.md Phases 3-4):
 * suspension, deactivation and rejection end the active session in the same transaction, so
 * the person is signed out on their very next request.
 *
 * Approval does NOT end a waiting applicant's status-only session: the app's pending screen
 * keeps polling GET /auth/registration-status, sees ACTIVE, and asks them to sign in again for
 * a full session.
 *
 * Every change goes through here, so the allowed transitions are enforced in one place:
 *
 *   PENDING_APPROVAL -> ACTIVE (approve) | REJECTED (reject) | DEACTIVATED (the applicant
 *                       deletes their own account; admins reject instead)
 *   REJECTED         -> ACTIVE (approve, to correct a mistaken rejection)
 *   ACTIVE           -> SUSPENDED | DEACTIVATED
 *   SUSPENDED        -> ACTIVE (reactivate) | DEACTIVATED
 *   DEACTIVATED      -> ACTIVE (reactivate)
 *
 * Asking for the status the account already has is a no-op (`changed: false`), so a repeated
 * admin action has no side effects.
 */

export const ALLOWED_TRANSITIONS: Readonly<Record<AccountStatus, readonly AccountStatus[]>> = {
  PENDING_APPROVAL: ['ACTIVE', 'REJECTED', 'DEACTIVATED'],
  REJECTED: ['ACTIVE'],
  ACTIVE: ['SUSPENDED', 'DEACTIVATED'],
  SUSPENDED: ['ACTIVE', 'DEACTIVATED'],
  DEACTIVATED: ['ACTIVE'],
};

export interface SetAccountStatusInput {
  userId: string;
  status: AccountStatus;
  /** Shown to the person for REJECTED / SUSPENDED / DEACTIVATED. */
  reason?: string | null;
  /**
   * Narrows the starting states this caller accepts. Approval and reactivation both end in
   * ACTIVE but start from different places: approving a suspended account is a mistake.
   */
  from?: readonly AccountStatus[];
  actor: AuditActor;
  now: Date;
  requestId?: string;
}

export interface SetAccountStatusResult {
  changed: boolean;
  /** The status before this call. */
  from: AccountStatus;
  sessionsRevoked: number;
}

const ENDS_SESSION: ReadonlySet<AccountStatus> = new Set(['REJECTED', 'SUSPENDED', 'DEACTIVATED']);
const APPROVABLE: ReadonlySet<AccountStatus> = new Set(['PENDING_APPROVAL', 'REJECTED']);

/**
 * Locks the user row for the rest of the transaction, so two admins acting on one account at
 * once are applied one after the other (the second sees the first one's result and becomes a
 * no-op instead of writing a duplicate audit row and outbox event). NO KEY UPDATE: rows that
 * merely reference the user (sessions, audit rows) can still be inserted meanwhile.
 */
export async function lockUser(
  tx: Tx,
  userId: string,
): Promise<{ status: AccountStatus; statusReason: string | null } | null> {
  const rows = await tx.$queryRaw<
    { status: AccountStatus; status_reason: string | null; erased_at: Date | null }[]
  >`
    SELECT status, status_reason, erased_at FROM users WHERE id = ${userId}::uuid
    FOR NO KEY UPDATE`;
  const row = rows[0];
  if (row?.erased_at) {
    // UK GDPR erasure is final: the person registers again as a new account (Phase 8).
    throw new UnprocessableError(
      "This account's personal data was erased, so it can't be changed.",
      ErrorCode.INVALID_STATE_TRANSITION,
      { erased: true },
    );
  }
  return row ? { status: row.status, statusReason: row.status_reason } : null;
}

export async function setAccountStatus(
  tx: Tx,
  input: SetAccountStatusInput,
): Promise<SetAccountStatusResult> {
  const before = await lockUser(tx, input.userId);
  if (!before) throw new NotFoundError();
  if (before.status === input.status) {
    return { changed: false, from: before.status, sessionsRevoked: 0 };
  }
  const allowedFrom = input.from ?? null;
  if (
    !ALLOWED_TRANSITIONS[before.status].includes(input.status) ||
    (allowedFrom !== null && !allowedFrom.includes(before.status))
  ) {
    throw new UnprocessableError(
      transitionMessage(before.status, input.status),
      ErrorCode.INVALID_STATE_TRANSITION,
      { from: before.status, to: input.status },
    );
  }

  const approving = input.status === 'ACTIVE' && APPROVABLE.has(before.status);
  const actorUserId = 'userId' in input.actor ? input.actor.userId : null;
  await tx.user.update({
    where: { id: input.userId },
    data: {
      status: input.status,
      statusChangedAt: input.now,
      statusReason: input.status === 'ACTIVE' ? null : (input.reason ?? null),
      ...(approving ? { approvedAt: input.now, approvedById: actorUserId } : {}),
    },
  });

  let sessionsRevoked = 0;
  if (ENDS_SESSION.has(input.status)) {
    sessionsRevoked = await revokeUserSessions(tx, input.userId, {
      reason: revocationReasonFor(input.status),
      now: input.now,
      ...(actorUserId ? { revokedById: actorUserId } : {}),
    });
  }

  await writeAuditLog(tx, {
    actor: input.actor,
    action: auditActionFor(before.status, input.status),
    target: { type: AuditTarget.USER, id: input.userId },
    before: { status: before.status },
    after: { status: input.status },
    metadata: {
      ...(input.reason ? { reason: input.reason } : {}),
      ...(sessionsRevoked > 0 ? { sessionsRevoked } : {}),
    },
    ...(input.requestId ? { requestId: input.requestId } : {}),
  });
  return { changed: true, from: before.status, sessionsRevoked };
}

function auditActionFor(from: AccountStatus, to: AccountStatus) {
  switch (to) {
    case 'ACTIVE':
      return APPROVABLE.has(from) ? AuditAction.ACCOUNT_APPROVED : AuditAction.ACCOUNT_REACTIVATED;
    case 'REJECTED':
      return AuditAction.ACCOUNT_REJECTED;
    case 'SUSPENDED':
      return AuditAction.ACCOUNT_SUSPENDED;
    case 'DEACTIVATED':
      return AuditAction.ACCOUNT_DEACTIVATED;
    case 'PENDING_APPROVAL':
      return AuditAction.USER_UPDATED;
  }
}

const STATUS_WORDS: Record<AccountStatus, string> = {
  PENDING_APPROVAL: 'waiting for approval',
  ACTIVE: 'active',
  REJECTED: 'rejected',
  SUSPENDED: 'suspended',
  DEACTIVATED: 'deactivated',
};

function transitionMessage(from: AccountStatus, to: AccountStatus): string {
  if (to === 'ACTIVE' && APPROVABLE.has(from)) {
    return `This account is ${STATUS_WORDS[from]}. Approve it instead.`;
  }
  if (to === 'ACTIVE') {
    return `This account is ${STATUS_WORDS[from]}. Reactivate it instead.`;
  }
  return `An account that is ${STATUS_WORDS[from]} can't be ${STATUS_WORDS[to]}.`;
}
