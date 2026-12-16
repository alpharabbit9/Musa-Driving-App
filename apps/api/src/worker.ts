import { Queue, Worker, type ConnectionOptions, type Processor } from 'bullmq';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EnvValidationError, loadEnv } from './config/env.js';
import { createDatabase } from './infrastructure/database/prisma.js';
import { createLogger, type AppLogger } from './infrastructure/logger/logger.js';
import {
  createErrorReporter,
  type ErrorReporter,
} from './infrastructure/monitoring/error-reporter.js';
import { BullMqOutboxPublisher, type OutboxJobData } from './infrastructure/outbox/outbox.js';
import { createPushProvider } from './infrastructure/push/push-provider.js';
import { defaultJobOptions, queueConnection, QueueName } from './infrastructure/queue/queues.js';
import { createBucketStorage } from './infrastructure/storage/storage-factory.js';
import {
  createNotificationsProcessor,
  createOutboxProcessor,
} from './jobs/notifications.processor.js';
import { createSystemProcessor, SystemJob } from './jobs/system.processor.js';
import { LiveKitRooms } from './infrastructure/livekit/livekit.js';
import { AttendanceJob } from './modules/attendance/attendance-reconciliation.js';
import { RoomGuard } from './modules/meetings/room-guard.js';
import { MeetingJob } from './modules/meetings/meeting-lifecycle.js';
import { Notifier } from './modules/notifications/notifier.js';
import { BullMqPushQueue } from './modules/notifications/push-sender.js';
import { BullMqReminderScheduler } from './modules/notifications/reminders.js';
import { registerGracefulShutdown } from './shared/lifecycle/shutdown.js';

/**
 * Background worker: a separate process from the API, built from the same codebase
 * (ADR-001, BACKGROUND_JOBS.md §6). It never polls the database in a tight loop (plan.md §3.3).
 *
 * Queues:
 * - `system`: schedules and housekeeping (heartbeat, meeting safety net, attendance clean-up,
 *   outbox sweep, cleanup).
 * - `outbox`: one job per outbox event, turned into notifications and reminder jobs.
 * - `notifications`: push sends and class reminders.
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env, { process: 'worker' });
  const connection = queueConnection(env.REDIS_URL);
  // Connects lazily: jobs that need the database wake it only when they run (plan.md §3.3).
  const db = createDatabase(env.DATABASE_URL);
  const now = () => new Date();
  const reporter = createErrorReporter(env, 'worker');
  const files = createBucketStorage(env, 'files', now);
  const backups = createBucketStorage(env, 'backups', now);

  const systemQueue = new Queue(QueueName.SYSTEM, { connection, defaultJobOptions });
  const outboxQueue = new Queue<OutboxJobData>(QueueName.OUTBOX, { connection, defaultJobOptions });
  const notificationsQueue = new Queue(QueueName.NOTIFICATIONS, {
    connection,
    defaultJobOptions,
  });

  // Upserting a scheduler keeps exactly one schedule, however many times the worker restarts.
  const every = (name: string, ms: number, jobName: string) =>
    systemQueue.upsertJobScheduler(
      name,
      { every: ms },
      { name: jobName, opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
  await every('heartbeat', 5 * 60_000, SystemJob.HEARTBEAT);
  // Safety net for meetings whose delayed auto-end job was lost (plan.md Phase 6).
  await every('meetings-end-overdue', 60 * 60_000, MeetingJob.END_OVERDUE_SWEEP);
  // Lost outbox events, pushes and reminders (plan.md §3.3: 15 minutes, not a tight loop).
  await every('outbox-sweep', 15 * 60_000, SystemJob.OUTBOX_SWEEP);
  await every('attendance-reconcile', 2 * 60_000, AttendanceJob.RECONCILE);
  await every('cleanup', 24 * 60 * 60_000, SystemJob.CLEANUP);
  // Cron times are UTC. 02:15 is quiet in both the UK and Bangladesh (08:15 there).
  const cron = (name: string, pattern: string, jobName: string) =>
    systemQueue.upsertJobScheduler(
      name,
      { pattern, tz: 'UTC' },
      { name: jobName, opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
  if (env.BACKUP_ENABLED) {
    await cron('backup', '15 2 * * *', SystemJob.BACKUP);
  } else {
    await systemQueue.removeJobScheduler('backup');
  }
  if (env.NEON_API_KEY && env.NEON_PROJECT_ID) {
    await cron('neon-usage', '0 9 * * 1', SystemJob.NEON_USAGE);
  } else {
    await systemQueue.removeJobScheduler('neon-usage');
  }

  // LiveKit (Phase 10–11): closing rooms of classes ended automatically, and the attendance
  // clean-up job asking who is still in a room.
  const rooms =
    env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET
      ? new LiveKitRooms({
          url: env.LIVEKIT_URL,
          apiKey: env.LIVEKIT_API_KEY,
          apiSecret: env.LIVEKIT_API_SECRET,
        })
      : null;

  const push = createPushProvider(env, logger);
  if (push.name === 'none') {
    logger.warn('No push provider is configured: pushes are recorded as skipped');
  }
  const pushQueue = new BullMqPushQueue(notificationsQueue);
  const notifier = new Notifier(pushQueue);
  const reminders = {
    db,
    logger,
    now,
    notifier,
    scheduler: new BullMqReminderScheduler(notificationsQueue, logger, now),
  };

  const workers = [
    startWorker(
      QueueName.SYSTEM,
      createSystemProcessor({
        logger,
        meetings: {
          db,
          logger,
          now,
          graceMinutes: env.MEETING_AUTO_END_GRACE_MINUTES,
          ...(rooms ? { rooms } : {}),
        },
        attendance: {
          db,
          logger,
          now,
          ...(rooms ? { rooms, guard: new RoomGuard({ db, logger, rooms, now }) } : {}),
        },
        sweep: { ...reminders, publisher: new BullMqOutboxPublisher(outboxQueue), pushQueue },
        files,
        ...(env.BACKUP_ENABLED
          ? {
              backup: {
                databaseUrl: env.DIRECT_URL ?? env.DATABASE_URL,
                storage: backups,
                logger,
                now,
                deployEnv: env.DEPLOY_ENV,
                retentionDays: env.BACKUP_RETENTION_DAYS,
              },
            }
          : {}),
        ...(env.NEON_API_KEY && env.NEON_PROJECT_ID
          ? {
              neon: {
                apiKey: env.NEON_API_KEY,
                projectId: env.NEON_PROJECT_ID,
                limitHours: env.NEON_COMPUTE_HOURS_LIMIT,
                alertPercent: env.NEON_USAGE_ALERT_PERCENT,
                logger,
                reporter,
              },
            }
          : {}),
      }),
      { concurrency: 1, connection, logger, reporter },
    ),
    startWorker(QueueName.OUTBOX, createOutboxProcessor(reminders), {
      concurrency: 4,
      connection,
      logger,
      reporter,
    }),
    startWorker(
      QueueName.NOTIFICATIONS,
      createNotificationsProcessor({ push: { db, logger, push, now }, reminders }),
      { concurrency: 8, connection, logger, reporter },
    ),
  ];
  void markReady(logger);
  // The heartbeat refreshes the file, so a worker that stops processing turns unhealthy.
  workers[0]?.on('completed', (job) => {
    if (job.name === SystemJob.HEARTBEAT) void markReady(logger);
  });

  logger.info(
    {
      queues: [QueueName.SYSTEM, QueueName.OUTBOX, QueueName.NOTIFICATIONS],
      deploy: env.DEPLOY_ENV,
      push: push.name,
      files: files.name,
      backups: env.BACKUP_ENABLED,
      liveKit: Boolean(env.LIVEKIT_URL),
      neonCheck: Boolean(env.NEON_API_KEY),
      sentry: reporter.enabled,
    },
    'Worker started',
  );

  registerGracefulShutdown(logger, [
    // Stop taking new jobs and let in-flight jobs finish (they are retried if interrupted).
    ...workers.map((worker) => ({ name: `${worker.name}-worker`, run: () => worker.close() })),
    { name: 'system-queue', run: () => systemQueue.close() },
    { name: 'outbox-queue', run: () => outboxQueue.close() },
    { name: 'notifications-queue', run: () => notificationsQueue.close() },
    { name: 'database', run: () => db.$disconnect() },
    { name: 'error-reporter', run: () => reporter.flush() },
  ]);
}

function startWorker(
  name: QueueName,
  processor: Processor,
  options: {
    concurrency: number;
    connection: ConnectionOptions;
    logger: AppLogger;
    reporter: ErrorReporter;
  },
): Worker {
  const { logger, reporter } = options;
  const worker = new Worker(name, processor, {
    connection: options.connection,
    concurrency: options.concurrency,
  });
  worker.on('failed', (job, err) => {
    logger.error(
      { err, queue: name, jobId: job?.id, jobName: job?.name, attempts: job?.attemptsMade },
      'Job failed',
    );
    // Report only when no retry is left, so a flaky network doesn't page anyone.
    const attempts = job?.opts.attempts ?? 1;
    if (!job || job.attemptsMade >= attempts || err.name === 'UnrecoverableError') {
      reporter.capture(err, { queue: name, jobName: job?.name ?? null });
    }
  });
  worker.on('error', (err) => {
    logger.error({ err, queue: name }, 'Worker error');
  });
  return worker;
}

/**
 * The container health check (infra/deployment/docker-compose.yml) checks that
 * /tmp/musa-worker-ready changed in the last 15 minutes: it appears once every queue
 * worker is running. The worker has no HTTP port to probe.
 */
async function markReady(logger: AppLogger): Promise<void> {
  try {
    await writeFile(join(tmpdir(), 'musa-worker-ready'), new Date().toISOString());
  } catch (err) {
    logger.warn({ err }, 'Could not write the worker ready file');
  }
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError) {
    console.error(err.message);
  } else {
    console.error('Worker failed to start', err);
  }
  process.exit(1);
});
