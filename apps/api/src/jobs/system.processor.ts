import { UnrecoverableError, type Job } from 'bullmq';
import type { AppLogger } from '../infrastructure/logger/logger.js';
import {
  AttendanceJob,
  reconcileAttendance,
  type ReconcileDeps,
} from '../modules/attendance/attendance-reconciliation.js';
import {
  endOverdueMeetings,
  MeetingJob,
  type AutoEndJobData,
  type EndOverdueDeps,
} from '../modules/meetings/meeting-lifecycle.js';
import { sweepOutbox, type SweepDeps } from '../modules/notifications/outbox-dispatcher.js';
import { runBackup, type BackupDeps } from './backup.js';
import { runCleanup } from './cleanup.js';
import { checkNeonUsage, type NeonUsageDeps } from './neon-usage.js';
import type { ObjectStorage } from '../infrastructure/storage/object-storage.js';

export const SystemJob = {
  /** Proves the worker is alive and processing. Repeats on a schedule. */
  HEARTBEAT: 'system.heartbeat',
  /** Re-queues lost outbox events, pushes and reminders. Every 15 minutes (plan.md §3.3). */
  OUTBOX_SWEEP: 'outbox.sweep',
  /** Deletes expired sign-in codes, old sessions, processed outbox rows, dead push tokens. */
  CLEANUP: 'system.cleanup',
  /** Nightly pg_dump to the backups bucket (plan.md Phase 8). Only when BACKUP_ENABLED. */
  BACKUP: 'system.backup',
  /** Weekly Neon compute-usage check (plan.md Phase 8). Only when NEON_API_KEY is set. */
  NEON_USAGE: 'system.neon_usage',
} as const;

export interface SystemProcessorDeps {
  logger: AppLogger;
  /** The meeting safety net (plan.md Phase 6). */
  meetings: EndOverdueDeps;
  /** The attendance clean-up job (plan.md Phase 11). */
  attendance: ReconcileDeps;
  /** The outbox, push and reminder sweep (plan.md Phase 7). */
  sweep: SweepDeps;
  /** The `files` bucket, for removing replaced and abandoned uploads. */
  files: ObjectStorage;
  /** Absent when backups are off. */
  backup?: BackupDeps;
  /** Absent when no Neon API key is set. */
  neon?: NeonUsageDeps;
}

/** Processor for the `system` queue: schedules and housekeeping. */
export function createSystemProcessor(deps: SystemProcessorDeps) {
  const { logger } = deps;
  return async (job: Job): Promise<void> => {
    switch (job.name) {
      case SystemJob.HEARTBEAT:
        logger.info({ jobId: job.id }, 'Worker heartbeat');
        return;
      case MeetingJob.AUTO_END: {
        const { meetingId } = job.data as AutoEndJobData;
        await endOverdueMeetings(deps.meetings, meetingId);
        return;
      }
      case MeetingJob.END_OVERDUE_SWEEP:
        await endOverdueMeetings(deps.meetings);
        return;
      case AttendanceJob.RECONCILE:
        await reconcileAttendance(deps.attendance);
        return;
      case SystemJob.OUTBOX_SWEEP:
        await sweepOutbox(deps.sweep);
        return;
      case SystemJob.CLEANUP:
        await runCleanup({
          db: deps.sweep.db,
          logger,
          now: deps.sweep.now,
          storage: deps.files,
        });
        return;
      case SystemJob.BACKUP:
        if (!deps.backup) throw new UnrecoverableError('Backups are not configured');
        await runBackup(deps.backup);
        return;
      case SystemJob.NEON_USAGE:
        if (!deps.neon) throw new UnrecoverableError('The Neon usage check is not configured');
        await checkNeonUsage(deps.neon);
        return;
      default:
        // Unknown jobs fail permanently instead of retrying forever.
        throw new UnrecoverableError(`Unknown system job: ${job.name}`);
    }
  };
}
