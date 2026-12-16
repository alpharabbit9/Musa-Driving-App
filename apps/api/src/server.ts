import { Queue } from 'bullmq';
import { createApp } from './app.js';
import { createApiServices } from './composition.js';
import { EnvValidationError, loadEnv } from './config/env.js';
import { createRedis, redisReadinessCheck } from './infrastructure/cache/redis.js';
import { createDatabase, databaseReadinessCheck } from './infrastructure/database/prisma.js';
import { createLogger } from './infrastructure/logger/logger.js';
import { createErrorReporter } from './infrastructure/monitoring/error-reporter.js';
import { BullMqOutboxPublisher, type OutboxJobData } from './infrastructure/outbox/outbox.js';
import { defaultJobOptions, queueConnection, QueueName } from './infrastructure/queue/queues.js';
import { BullMqMeetingScheduler } from './modules/meetings/meeting-lifecycle.js';
import { registerGracefulShutdown } from './shared/lifecycle/shutdown.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env, { process: 'api' });
  const errorReporter = createErrorReporter(env, 'api');

  const db = createDatabase(env.DATABASE_URL);
  const redis = createRedis(env.REDIS_URL);
  // Connect eagerly so a wrong REDIS_URL is reported at startup, not on the first request.
  // The database connects lazily on first query (keeps Neon idle until it's needed).
  await redis.connect().catch((err: unknown) => {
    logger.warn({ err }, 'Redis is not reachable yet; /ready will report not ready');
  });

  // Outbox fast path: events are enqueued after their transaction commits (plan.md §3).
  const outboxQueue = new Queue<OutboxJobData>(QueueName.OUTBOX, {
    connection: queueConnection(env.REDIS_URL),
    defaultJobOptions,
  });

  // Delayed jobs for meetings (auto-end safety net), processed by the worker's system queue.
  const systemQueue = new Queue(QueueName.SYSTEM, {
    connection: queueConnection(env.REDIS_URL),
    defaultJobOptions,
  });

  const services = createApiServices({
    env,
    db,
    redis,
    logger,
    outboxPublisher: new BullMqOutboxPublisher(outboxQueue),
    meetingScheduler: new BullMqMeetingScheduler(systemQueue),
  });

  const app = createApp({
    env,
    logger,
    readinessChecks: [databaseReadinessCheck(db), redisReadinessCheck(redis)],
    services,
    errorReporter,
  });

  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info(
      {
        port: env.PORT,
        host: env.HOST,
        deploy: env.DEPLOY_ENV,
        docs: env.API_DOCS_ENABLED,
        sms: services.sms.name,
        photos: services.photos.available,
        website: services.webOrigin ?? 'off',
        sentry: errorReporter.enabled,
      },
      'API listening',
    );
  });

  // Caddy keeps idle connections to us for 2 minutes and reuses them. Node's default is to close
  // them after 5 seconds, and a request sent at that moment is lost (a 502 for the app), so let
  // the proxy be the one that closes first.
  server.keepAliveTimeout = 125_000;

  registerGracefulShutdown(logger, [
    {
      name: 'http',
      run: () =>
        new Promise<void>((resolve, reject) => {
          // Connections still answering a request go idle afterwards; close those too.
          const idle = setInterval(() => {
            server.closeIdleConnections();
          }, 250);
          server.close((err) => {
            clearInterval(idle);
            if (err) reject(err);
            else resolve();
          });
          server.closeIdleConnections();
        }),
    },
    { name: 'outbox-queue', run: () => outboxQueue.close() },
    { name: 'system-queue', run: () => systemQueue.close() },
    { name: 'redis', run: () => redis.quit() },
    { name: 'database', run: () => db.$disconnect() },
    { name: 'sentry', run: () => errorReporter.flush() },
  ]);
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError) {
    console.error(err.message);
  } else {
    console.error('API failed to start', err);
  }
  process.exit(1);
});
