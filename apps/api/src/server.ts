import { createApp } from './app.js';
import { EnvValidationError, loadEnv } from './config/env.js';
import { createRedis, redisReadinessCheck } from './infrastructure/cache/redis.js';
import { createDatabase, databaseReadinessCheck } from './infrastructure/database/prisma.js';
import { createLogger } from './infrastructure/logger/logger.js';
import { registerGracefulShutdown } from './shared/lifecycle/shutdown.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env, { process: 'api' });

  const db = createDatabase(env.DATABASE_URL);
  const redis = createRedis(env.REDIS_URL);
  // Connect eagerly so a wrong REDIS_URL is reported at startup, not on the first request.
  // The database connects lazily on first query (keeps Neon idle until it's needed).
  await redis.connect().catch((err: unknown) => {
    logger.warn({ err }, 'Redis is not reachable yet; /ready will report not ready');
  });

  const app = createApp({
    env,
    logger,
    readinessChecks: [databaseReadinessCheck(db), redisReadinessCheck(redis)],
  });

  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info({ port: env.PORT, host: env.HOST, docs: env.API_DOCS_ENABLED }, 'API listening');
  });

  registerGracefulShutdown(logger, [
    {
      name: 'http',
      run: () =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => {
            if (err) reject(err);
            else resolve();
          });
          server.closeIdleConnections();
        }),
    },
    { name: 'redis', run: () => redis.quit() },
    { name: 'database', run: () => db.$disconnect() },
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
