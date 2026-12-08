import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { requestId } from '../../src/middleware/request-id.js';
import {
  AccountNotActiveError,
  type AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  ServiceUnavailableError,
  UnauthenticatedError,
  UnprocessableError,
  ValidationError,
} from '../../src/shared/errors/app-error.js';
import { ERROR_CATALOGUE, ERROR_CODES, ErrorCode } from '../../src/shared/errors/error-codes.js';
import { silentLogger } from '../helpers/test-app.js';

function appThrowing(err: unknown) {
  const app = express();
  app.use(requestId());
  app.get('/boom', () => {
    throw err;
  });
  app.use(notFoundHandler());
  app.use(errorHandler(silentLogger));
  return app;
}

describe('error catalogue', () => {
  it('maps every code to itself and documents it', () => {
    for (const code of ERROR_CODES) {
      expect(ErrorCode[code]).toBe(code);
      expect(ERROR_CATALOGUE[code].description.length).toBeGreaterThan(10);
    }
  });

  it('every error class is sent with the status its code is catalogued with', () => {
    const errors: AppError[] = [
      new ValidationError([]),
      new UnauthenticatedError(),
      new UnauthenticatedError('x', ErrorCode.TOKEN_EXPIRED),
      new UnauthenticatedError('x', ErrorCode.SESSION_REVOKED),
      new ForbiddenError(),
      new AccountNotActiveError('PENDING_APPROVAL'),
      new AccountNotActiveError('REJECTED'),
      new AccountNotActiveError('SUSPENDED'),
      new AccountNotActiveError('DEACTIVATED'),
      new NotFoundError(),
      new ConflictError('x', ErrorCode.ACTIVE_SESSION_EXISTS),
      new UnprocessableError('x', ErrorCode.INVALID_STATE_TRANSITION),
      new RateLimitedError(3),
      new ServiceUnavailableError(),
    ];
    for (const err of errors) {
      expect({ code: err.code, status: err.status }).toEqual({
        code: err.code,
        status: ERROR_CATALOGUE[err.code].status,
      });
    }
  });
});

describe('error envelope', () => {
  it('sends { error: { code, message, details, requestId } } and nothing else', async () => {
    const res = await request(
      appThrowing(
        new ConflictError('An active session already exists.', ErrorCode.ACTIVE_SESSION_EXISTS),
      ),
    )
      .get('/boom')
      .set('x-request-id', 'client_req_12345');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: {
        code: 'ACTIVE_SESSION_EXISTS',
        message: 'An active session already exists.',
        details: null,
        requestId: 'client_req_12345',
      },
    });
  });

  it('tells the app why an account is blocked, in plain English', async () => {
    const res = await request(appThrowing(new AccountNotActiveError('SUSPENDED'))).get('/boom');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect(res.body.error.message).toMatch(/contact the school/);
  });

  it('includes Retry-After and the wait in details for 429', async () => {
    const res = await request(appThrowing(new RateLimitedError(12.3))).get('/boom');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('13');
    expect(res.body.error.details).toEqual({ retryAfterSeconds: 13 });
  });

  it('hides database errors (and the row data they carry) behind INTERNAL_ERROR', async () => {
    const dbError = Object.assign(new Error('violates check constraint'), {
      code: 'P2039',
      meta: { detail: 'Failing row contains (+447700900123, Sam Taylor)' },
    });
    const res = await request(appThrowing(dbError)).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('447700900123');
    expect(JSON.stringify(res.body)).not.toContain('constraint');
  });
});
