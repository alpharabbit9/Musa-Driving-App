import { Queue, Worker } from 'bullmq';
import { EnvValidationError, loadEnv } from './config/env.js';
import { createLogger } from './infrastructure/logger/logger.js';
import { defaultJobOptions, queueConnection, QueueName } from './infrastructure/queue/queues.js';
import { createSystemProcessor, SystemJob } from './jobs/system.processor.js';
import { registerGracefulShutdown } from './shared/lifecycle/shutdown.js';

/**
 * Background worker: a separate process from the API, built from the same codebase
 * (ADR-001, BACKGROUND_JOBS.md §6). It never polls the database in a tight loop (plan.md §3.3).
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env, { process: 'worker' });
  const connection = queueConnection(env.REDIS_URL);

  const systemQueue = new Queue(QueueName.SYSTEM, { connection, defaultJobOptions });

  // Heartbeat every 5 minutes. Upserting the scheduler keeps exactly one schedule,
  // however many times the worker restarts.
  await systemQueue.upsertJobScheduler(
    'heartbeat',
    { every: 5 * 60 * 1000 },
    { name: SystemJob.HEARTBEAT, opts: { removeOnComplete: true, removeOnFail: 100 } },
  );

  const systemWorker = new Worker(QueueName.SYSTEM, createSystemProcessor(logger), {
    connection,
    concurrency: 1,
  });

  systemWorker.on('failed', (job, err) => {
    logger.error(
      { err, jobId: job?.id, jobName: job?.name, attempts: job?.attemptsMade },
      'Job failed',
    );
  });
  systemWorker.on('error', (err) => {
    logger.error({ err }, 'Worker error');
  });

  logger.info({ queues: [QueueName.SYSTEM] }, 'Worker started');

  registerGracefulShutdown(logger, [
    // Stop taking new jobs and let in-flight jobs finish (they are retried if interrupted).
    { name: 'system-worker', run: () => systemWorker.close() },
    { name: 'system-queue', run: () => systemQueue.close() },
  ]);
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError) {
    console.error(err.message);
  } else {
    console.error('Worker failed to start', err);
  }
  process.exit(1);
});
