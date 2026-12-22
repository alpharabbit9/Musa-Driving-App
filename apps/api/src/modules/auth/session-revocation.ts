import type { SessionRevocationReason } from '../../generated/prisma/client.js';
import type { DbClient } from '../../infrastructure/database/transaction.js';

/**
 * Ending sessions (ADR-002, AUTHENTICATION §8). Revocation only ever sets `revoked_at`, so the
 * history stays for the admin's Device & Session view (Phase 4). The next request with that
 * session's access token fails in `authenticate`, and its refresh token stops working.
 */

export interface RevokeOptions {
  reason: SessionRevocationReason;
  now: Date;
  /** The admin who did it, for ADMIN_REVOKED (Phase 4). */
  revokedById?: string;
}

/**
 * Endings that mean "this phone is no longer signed in": its push tokens stop receiving
 * (plan.md Phase 7). Account-status endings (suspended, rejected, ...) keep them, so the
 * person still gets the notice that explains what happened.
 */
const SIGNS_OUT_DEVICE: ReadonlySet<SessionRevocationReason> = new Set([
  'LOGOUT',
  'ADMIN_REVOKED',
  'REFRESH_TOKEN_REUSE',
  'EXPIRED',
]);

/** Revokes one session. Returns false if it was already revoked (idempotent). */
export async function revokeSession(
  client: DbClient,
  sessionId: string,
  options: RevokeOptions,
): Promise<boolean> {
  const result = await client.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: {
      revokedAt: options.now,
      revocationReason: options.reason,
      revokedById: options.revokedById ?? null,
    },
  });
  if (result.count === 1 && SIGNS_OUT_DEVICE.has(options.reason)) {
    await client.pushToken.updateMany({
      where: { invalidatedAt: null, device: { sessions: { some: { id: sessionId } } } },
      data: { invalidatedAt: options.now },
    });
  }
  return result.count === 1;
}

/**
 * Someone stopped being an instructor or admin, so the one-session rule applies again. The app
 * stays signed in and the website is signed out; with only one of them open, nothing ends.
 */
export async function keepOneSession(client: DbClient, userId: string, now: Date): Promise<void> {
  const open = await client.session.findMany({
    where: { userId, revokedAt: null },
    select: { id: true, client: true, expiresAt: true },
  });
  const live = open.filter((session) => session.expiresAt > now);
  for (const session of open) {
    if (!live.includes(session)) {
      await revokeSession(client, session.id, { reason: 'EXPIRED', now });
    } else if (live.length > 1 && session.client === 'WEB') {
      await revokeSession(client, session.id, { reason: 'ACCOUNT_STATUS_CHANGED', now });
    }
  }
  await client.session.updateMany({
    where: { userId, revokedAt: null },
    data: { staff: false },
  });
}

/** Revokes the user's active sessions, if any. Returns how many. */
export async function revokeUserSessions(
  client: DbClient,
  userId: string,
  options: RevokeOptions,
): Promise<number> {
  const result = await client.session.updateMany({
    where: { userId, revokedAt: null },
    data: {
      revokedAt: options.now,
      revocationReason: options.reason,
      revokedById: options.revokedById ?? null,
    },
  });
  return result.count;
}
