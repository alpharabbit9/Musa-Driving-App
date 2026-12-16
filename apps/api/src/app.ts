import type { IncomingMessage, ServerResponse } from 'node:http';
import cors from 'cors';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import type { Env } from './config/env.js';
import { mountApiRoutes, type ApiServices } from './composition.js';
import type { ReadinessCheck } from './infrastructure/health/readiness.js';
import { serializeError, type AppLogger } from './infrastructure/logger/logger.js';
import type { ErrorReporter } from './infrastructure/monitoring/error-reporter.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { requestId } from './middleware/request-id.js';
import { healthRouter } from './modules/health/health.routes.js';
import { generateOpenApiDocument } from './openapi/document.js';
import { AppError } from './shared/errors/app-error.js';
import { ErrorCode } from './shared/errors/error-codes.js';

export interface AppDependencies {
  env: Pick<
    Env,
    'NODE_ENV' | 'CORS_ALLOWED_ORIGINS' | 'TRUST_PROXY_HOPS' | 'BODY_LIMIT' | 'API_DOCS_ENABLED'
  >;
  logger: AppLogger;
  readinessChecks: ReadinessCheck[];
  /** Business modules. Omitted in tests that only exercise the HTTP shell. */
  services?: ApiServices;
  /** Sentry in staging and production (5xx only). */
  errorReporter?: ErrorReporter;
}

/** Paths that would flood the logs if logged on every call (uptime monitor, probes). */
const QUIET_PATHS = new Set(['/health', '/ready']);

/**
 * Builds the Express application. Has no side effects (no listening, no connections),
 * so tests can create it with fake dependencies.
 */
export function createApp(deps: AppDependencies): Express {
  const { env, logger } = deps;
  const app = express();

  app.disable('x-powered-by');
  // Only trust X-Forwarded-* from a known number of proxies (RATE_LIMITING.md §5).
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  app.use(requestId());
  app.use(
    pinoHttp({
      logger,
      genReqId: (_req: IncomingMessage, res: ServerResponse) =>
        (res as express.Response).locals.requestId as string,
      autoLogging: { ignore: (req) => QUIET_PATHS.has(req.url?.split('?')[0] ?? '') },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      // Log the path only: query strings can carry identifiers we don't want in logs.
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          path: req.url.split('?')[0],
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
        // pino-http swaps in its own err serializer unless given one; keep ours so DB row
        // details (phone numbers) stay redacted in request logs too.
        err: serializeError,
      },
    }),
  );

  app.use(helmet());
  app.use(
    cors({
      // Mobile apps send no Origin header and are allowed. Browsers must be on the allowlist.
      // The join website shares the API's address, but browsers still send Origin with a POST.
      origin: (origin, callback) => {
        if (
          !origin ||
          env.CORS_ALLOWED_ORIGINS.includes(origin) ||
          origin === deps.services?.webOrigin
        ) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, ErrorCode.ORIGIN_NOT_ALLOWED, 'This origin is not allowed.'));
      },
      credentials: true,
      exposedHeaders: ['x-request-id', 'retry-after'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: env.BODY_LIMIT }));

  app.use(healthRouter({ logger, readinessChecks: deps.readinessChecks }));

  if (env.API_DOCS_ENABLED) {
    const document = generateOpenApiDocument();
    app.get('/api/openapi.json', (_req, res) => {
      res.json(document);
    });
    // Swagger UI needs inline scripts and styles, so relax CSP for this path only.
    app.use(
      '/api/docs',
      helmet({ contentSecurityPolicy: false }),
      swaggerUi.serve,
      swaggerUi.setup(document, { customSiteTitle: 'Musa API docs' }),
    );
  }

  const v1 = Router();
  if (deps.services) {
    mountApiRoutes(v1, deps.services);
  }
  app.use('/api/v1', v1);

  app.use(notFoundHandler());
  app.use(errorHandler(logger, deps.errorReporter));

  return app;
}
