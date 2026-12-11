import type { ErrorRequestHandler, RequestHandler } from 'express';
import { z } from 'zod';
import type { AppLogger } from '../infrastructure/logger/logger.js';
import {
  noopErrorReporter,
  type ErrorReporter,
} from '../infrastructure/monitoring/error-reporter.js';
import { AppError } from '../shared/errors/app-error.js';
import { ErrorCode } from '../shared/errors/error-codes.js';
import type { ErrorBody } from '../shared/http/response.js';

interface BodyParserError extends Error {
  type?: string;
  status?: number;
}

function isBodyParserError(err: unknown): err is BodyParserError {
  return err instanceof Error && typeof (err as BodyParserError).type === 'string';
}

/** Maps a thrown value to a safe client error. Never leaks stack traces or internals. */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (err instanceof z.ZodError) {
    return new AppError(
      400,
      ErrorCode.VALIDATION_ERROR,
      'The request is invalid.',
      err.issues.map((issue) => ({
        path: issue.path.join('.'),
        code: issue.code,
        message: issue.message,
      })),
    );
  }

  if (isBodyParserError(err)) {
    switch (err.type) {
      case 'entity.parse.failed':
        return new AppError(400, ErrorCode.MALFORMED_JSON, 'The request body is not valid JSON.');
      case 'entity.too.large':
        return new AppError(413, ErrorCode.PAYLOAD_TOO_LARGE, 'The request body is too large.');
      case 'encoding.unsupported':
      case 'charset.unsupported':
        return new AppError(415, ErrorCode.UNSUPPORTED_MEDIA_TYPE, 'Unsupported request encoding.');
      default:
        break;
    }
  }

  return new AppError(500, ErrorCode.INTERNAL_ERROR, 'Something went wrong. Please try again.');
}

export function errorHandler(
  logger: AppLogger,
  reporter: ErrorReporter = noopErrorReporter,
): ErrorRequestHandler {
  return (err: unknown, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const appError = toAppError(err);
    const requestId = (res.locals.requestId as string | undefined) ?? 'unknown';

    if (appError.status >= 500) {
      logger.error({ err, requestId, method: req.method, path: req.path }, 'Unhandled error');
      // Route pattern, not the URL: ids in paths stay on the server.
      const route = (req.route as { path?: string } | undefined)?.path ?? 'unmatched';
      reporter.capture(err, { requestId, method: req.method, route: `${req.baseUrl}${route}` });
    } else {
      logger.debug({ requestId, code: appError.code, status: appError.status }, 'Client error');
    }

    const body: ErrorBody = {
      error: {
        code: appError.code,
        message: appError.message,
        details: appError.details ?? null,
        requestId,
      },
    };
    res.set(appError.headers).status(appError.status).json(body);
  };
}

export function notFoundHandler(): RequestHandler {
  return (_req, _res, next) => {
    next(new AppError(404, ErrorCode.ROUTE_NOT_FOUND, 'This endpoint does not exist.'));
  };
}
