import type { Database } from '../infrastructure/database/prisma.js';
import type { AppLogger } from '../infrastructure/logger/logger.js';
import type { ObjectStorage } from '../infrastructure/storage/object-storage.js';
import { deleteStoredFiles, erasePersonalData } from '../modules/admin/admin-privacy.service.js';
import { readPlatformSettings } from '../shared/settings/platform-settings.js';

/**
 * Daily housekeeping (plan.md Phases 7 and 8). Each step deletes a bounded batch of rows that
 * are no longer needed, so it is safe to repeat and never holds long locks.
 *
 * Retention periods the admin can change (Platform settings, UK GDPR): notifications, ended
 * sessions, security events and rejected accounts. The rest are fixed below. Audit logs are kept:
 * they are the record of who changed what, and never hold phone numbers. Names and
 * typed reasons are cleared from them when an account is erased.
 */

const DAY = 24 * 3600 * 1000;

export const RETENTION = {
  /** Sign-in codes expire after 5 minutes; keep a day for support questions. */
  otpChallengesDays: 1,
  /** Processed outbox rows. */
  dispatchedOutboxDays: 30,
  /** Push tokens that stopped working (uninstalled, signed out). */
  invalidPushTokensDays: 30,
  /** Photo uploads that were started and never confirmed. */
  abandonedUploadsDays: 1,
} as const;

const BATCH = 5_000;
/** Accounts erased per run: each is its own transaction, so a run stays short. */
const ERASE_BATCH = 50;
/** Stored objects removed per run (one storage call each). */
const FILE_BATCH = 200;

/** The audit log's system actor for everything this job changes. */
export const CLEANUP_ACTOR = { system: 'worker:cleanup' } as const;

export interface CleanupResult {
  otpChallenges: number;
  sessions: number;
  outboxEvents: number;
  pushTokens: number;
  notifications: number;
  securityEvents: number;
  rejectedAccountsErased: number;
  files: number;
}

export interface CleanupDeps {
  db: Database;
  logger: AppLogger;
  now: () => Date;
  /** The `files` bucket. Without one, file rows are still tidied but no objects exist. */
  storage: ObjectStorage;
}

export async function runCleanup(deps: CleanupDeps): Promise<CleanupResult> {
  const now = deps.now().getTime();
  const before = (days: number) => new Date(now - days * DAY);
  const { db } = deps;
  const { values: settings } = await readPlatformSettings(db);

  const otpChallenges = await deleteBatch(
    db,
    'otp_challenges',
    'expires_at',
    before(RETENTION.otpChallengesDays),
  );
  const sessionCutoff = before(settings.sessionRetentionDays);
  const sessions = await db.$executeRaw`
    DELETE FROM sessions WHERE id IN (
      SELECT id FROM sessions
      WHERE (revoked_at IS NOT NULL AND revoked_at < ${sessionCutoff})
         OR (revoked_at IS NULL AND expires_at < ${sessionCutoff})
      LIMIT ${BATCH})`;
  const outboxEvents = await db.$executeRaw`
    DELETE FROM outbox_events WHERE id IN (
      SELECT id FROM outbox_events
      WHERE status = 'DISPATCHED' AND dispatched_at < ${before(RETENTION.dispatchedOutboxDays)}
      LIMIT ${BATCH})`;
  const pushTokens = await deleteBatch(
    db,
    'push_tokens',
    'invalidated_at',
    before(RETENTION.invalidPushTokensDays),
  );
  const notifications = await deleteBatch(
    db,
    'notifications',
    'created_at',
    before(settings.notificationRetentionDays),
  );

  // security_events is append-only; a retention purge opts in for its own transaction only.
  const securityCutoff = before(settings.securityEventRetentionDays);
  const securityEvents = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('musa.retention_purge', 'on', true)`;
    return tx.$executeRaw`
      DELETE FROM security_events WHERE id IN (
        SELECT id FROM security_events WHERE created_at < ${securityCutoff} LIMIT ${BATCH})`;
  });

  const rejectedAccountsErased = await eraseOldRejectedAccounts(
    deps,
    before(settings.rejectedAccountRetentionDays),
  );
  const files = await removeUnusedFiles(deps, before(RETENTION.abandonedUploadsDays));

  const result = {
    otpChallenges,
    sessions,
    outboxEvents,
    pushTokens,
    notifications,
    securityEvents,
    rejectedAccountsErased,
    files,
  };
  deps.logger.info(result, 'Daily cleanup finished');
  return result;
}

/**
 * Rejected registrations are kept for a while (so a repeat applicant can be recognised), then
 * their personal data is erased. Deactivated accounts are never erased automatically: an admin
 * decides (Users → Erase personal data).
 */
async function eraseOldRejectedAccounts(deps: CleanupDeps, cutoff: Date): Promise<number> {
  const { db } = deps;
  const candidates = await db.user.findMany({
    where: { status: 'REJECTED', erasedAt: null, statusChangedAt: { lt: cutoff } },
    select: { id: true },
    orderBy: { statusChangedAt: 'asc' },
    take: ERASE_BATCH,
  });
  let erased = 0;
  for (const { id } of candidates) {
    try {
      const keys = await db.$transaction(async (tx) => {
        // Re-check under the row lock: an admin may have changed it since the query above.
        const rows = await tx.$queryRaw<
          { status: string; erased_at: Date | null; changed: Date }[]
        >`
          SELECT status, erased_at, status_changed_at AS changed FROM users WHERE id = ${id}::uuid FOR UPDATE`;
        const row = rows[0];
        if (!row || row.status !== 'REJECTED' || row.erased_at || row.changed >= cutoff)
          return null;
        const result = await erasePersonalData(tx, id, CLEANUP_ACTOR, deps.now());
        return result.storageKeys;
      });
      if (keys === null) continue;
      erased += 1;
      await deleteStoredFiles(deps, keys);
    } catch (err) {
      // One bad account must not stop the rest; it is retried tomorrow.
      deps.logger.error({ err, userId: id }, 'Could not erase a rejected account');
    }
  }
  return erased;
}

/** Abandoned uploads and replaced photos: delete the object, then the row. */
async function removeUnusedFiles(deps: CleanupDeps, abandonedBefore: Date): Promise<number> {
  const { db, storage } = deps;
  const rows = await db.file.findMany({
    where: {
      OR: [{ status: 'DELETED' }, { status: 'PENDING_UPLOAD', createdAt: { lt: abandonedBefore } }],
      profilePhotoUser: null,
    },
    select: { id: true, storageKey: true },
    orderBy: { createdAt: 'asc' },
    take: FILE_BATCH,
  });
  let removed = 0;
  for (const row of rows) {
    if (storage.name !== 'none') {
      try {
        await storage.delete(row.storageKey);
      } catch (err) {
        deps.logger.warn({ err, fileId: row.id }, 'Could not delete a stored file; will retry');
        continue;
      }
    }
    removed += await db.file
      .deleteMany({ where: { id: row.id, profilePhotoUser: null } })
      .then((r) => r.count);
  }
  return removed;
}

async function deleteBatch(
  db: Database,
  table: 'otp_challenges' | 'push_tokens' | 'notifications',
  column: 'expires_at' | 'invalidated_at' | 'created_at',
  cutoff: Date,
): Promise<number> {
  // Table and column come from the fixed unions above, never from input.
  return db.$executeRawUnsafe(
    `DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE ${column} < $1 LIMIT ${BATCH.toString()})`,
    cutoff,
  );
}
