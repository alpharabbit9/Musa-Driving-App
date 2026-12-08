import { UnrecoverableError, type Job } from 'bullmq';
import type { AppLogger } from '../infrastructure/logger/logger.js';

export const SystemJob = {
  /** Proves the worker is alive and processing. Repeats on a schedule. */
  HEARTBEAT: 'system.heartbeat',
} as const;

/**
 * Processor for the `system` queue. Later phases add cleanup, outbox sweep (every ~15 min,
 * plan.md §3.3), backups and usage checks here.
 */
export function createSystemProcessor(logger: AppLogger) {
  return (job: Job): Promise<void> => {
    switch (job.name) {
      case SystemJob.HEARTBEAT:
        logger.info({ jobId: job.id }, 'Worker heartbeat');
        return Promise.resolve();
      default:
        // Unknown jobs fail permanently instead of retrying forever.
        return Promise.reject(new UnrecoverableError(`Unknown system job: ${job.name}`));
    }
  };
}
