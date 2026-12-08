import { Router } from 'express';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { runReadinessChecks, type ReadinessCheck } from '../../infrastructure/health/readiness.js';
import { ServiceUnavailableError } from '../../shared/errors/app-error.js';
import { sendData } from '../../shared/http/response.js';

/**
 * `/health`: liveness. Process only; it must NOT touch the database (plan.md §3.3), because
 * the uptime monitor calls it often and Neon's free tier pauses an idle database.
 *
 * `/ready`: readiness. Checks the database and Redis. Call it rarely (deploys, orchestrator
 * readiness probes). Failure details are logged, never returned to the caller.
 */
export function healthRouter(deps: {
  logger: AppLogger;
  readinessChecks: ReadinessCheck[];
}): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    sendData(res, { status: 'ok' });
  });

  router.get('/ready', async (_req, res) => {
    const result = await runReadinessChecks(deps.readinessChecks);
    if (!result.ready) {
      deps.logger.warn(
        { checks: result.checks, requestId: res.locals.requestId as string },
        'Readiness check failed',
      );
      throw new ServiceUnavailableError('The service is not ready yet.');
    }
    sendData(res, { status: 'ready' });
  });

  return router;
}
