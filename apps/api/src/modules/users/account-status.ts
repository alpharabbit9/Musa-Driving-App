import type { AccountStatus } from '../../generated/prisma/client.js';
import type { Tx } from '../../infrastructure/database/transaction.js';
import {
  AuditAction,
  AuditTarget,
  writeAuditLog,
  type AuditActor,
} from '../../shared/audit/audit-log.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { revokeUserSessions } from '../auth/session-revocation.js';
import { revocationReasonFor } from '../auth/session.service.js';

/**
 * Changing an account's status, with its session consequences (ADR-002, plan.md Phase 3):
 * suspension, deactivation and rejection end the active session in the same transaction, so
 * the person is signed out on their very next request.
 *
 * Approval does NOT end a waiting applicant's status-only session: the app's pending screen
 * keeps polling GET /auth/registration-status, sees ACTIVE, and asks them to sign in again for
 * a full session.
 *
 * Phase 4 adds the admin endpoints, the allowed transitions and the outbox events on top.
 */

export interface SetAccountStatusInput {
  userId: string;
  status: AccountStatus;
  /** Shown to the person for REJECTED / SUSPENDED / DEACTIVATED. */
  reason?: string | null;
  actor: AuditActor;
  now: Date;
}

export interface SetAccountStatusResult {
  changed: boolean;
  sessionsRevoked: number;
}

const ENDS_SESSION: ReadonlySet<AccountStatus> = new Set(['REJECTED', 'SUSPENDED', 'DEACTIVATED']);

export async function setAccountStatus(
  tx: Tx,
  input: SetAccountStatusInput,
): Promise<SetAccountStatusResult> {
  const before = await tx.user.findUnique({
    where: { id: input.userId },
    select: { status: true, statusReason: true },
  });
  if (!before) throw new NotFoundError();
  if (before.status === input.status) return { changed: false, sessionsRevoked: 0 };

  const approving = before.status === 'PENDING_APPROVAL' && input.status === 'ACTIVE';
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
  });
  return { changed: true, sessionsRevoked };
}

function auditActionFor(from: AccountStatus, to: AccountStatus) {
  switch (to) {
    case 'ACTIVE':
      return from === 'PENDING_APPROVAL'
        ? AuditAction.ACCOUNT_APPROVED
        : AuditAction.ACCOUNT_REACTIVATED;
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
