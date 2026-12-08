import type { AppLogger } from '../../infrastructure/logger/logger.js';

type ShutdownStep = { name: string; run: () => Promise<unknown> };

/**
 * Runs cleanup steps in order on SIGTERM/SIGINT, then exits (DEPLOYMENT.md §8).
 * A hard timeout guarantees the process exits even if a step hangs.
 */
export function registerGracefulShutdown(
  logger: AppLogger,
  steps: ShutdownStep[],
  options: { timeoutMs?: number } = {},
): void {
  const timeoutMs = options.timeoutMs ?? 15_000;
  let shuttingDown = false;

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');

    const forceExit = setTimeout(() => {
      logger.error({ timeoutMs }, 'Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, timeoutMs);
    forceExit.unref();

    let failed = false;
    for (const step of steps) {
      try {
        await step.run();
        logger.debug({ step: step.name }, 'Shutdown step complete');
      } catch (err) {
        failed = true;
        logger.error({ err, step: step.name }, 'Shutdown step failed');
      }
    }

    logger.info('Shutdown complete');
    logger.flush();
    process.exit(failed ? 1 : 0);
  };

  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}
