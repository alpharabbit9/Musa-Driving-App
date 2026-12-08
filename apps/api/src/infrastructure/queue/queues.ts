import type { ConnectionOptions, DefaultJobOptions } from 'bullmq';

/**
 * Queue names. Each queue groups jobs with similar retry and concurrency needs
 * (BACKGROUND_JOBS.md §2). Processors are registered in src/jobs/.
 */
export const QueueName = {
  /** Housekeeping: heartbeat, cleanup, outbox sweep, usage checks. */
  SYSTEM: 'system',
  /** Push and in-app notification delivery (Phase 7). */
  NOTIFICATIONS: 'notifications',
  /**
   * Outbox dispatch: one job per outbox event, job id = outbox event id (plan.md §3). The API
   * enqueues after commit; the worker's processor and 15-minute sweep arrive in Phase 7.
   */
  OUTBOX: 'outbox',
} as const;

export type QueueName = (typeof QueueName)[keyof typeof QueueName];

/**
 * BullMQ connection options from a Redis URL. Workers need `maxRetriesPerRequest: null`
 * so blocking commands are not interrupted.
 */
export function queueConnection(redisUrl: string): ConnectionOptions {
  return { url: redisUrl, maxRetriesPerRequest: null };
}

/** Bounded exponential backoff and bounded retention (BACKGROUND_JOBS.md §5). */
export const defaultJobOptions: DefaultJobOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};
