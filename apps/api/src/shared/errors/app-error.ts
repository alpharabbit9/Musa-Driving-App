import { ErrorCode } from './error-codes.js';

/**
 * Base class for expected, client-facing errors. Anything that is not an AppError is treated
 * as an unexpected 500 and its details are never sent to the client.
 *
 * Codes come from the catalogue in error-codes.ts, so every code a client can receive is
 * documented in the OpenAPI contract.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details: unknown = null,
    public readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class ValidationError extends AppError {
  constructor(details: unknown, message = 'The request is invalid.') {
    super(400, ErrorCode.VALIDATION_ERROR, message, details);
  }
}

type UnauthenticatedCode =
  | typeof ErrorCode.UNAUTHENTICATED
  | typeof ErrorCode.TOKEN_INVALID
  | typeof ErrorCode.TOKEN_EXPIRED
  | typeof ErrorCode.SESSION_REVOKED
  | typeof ErrorCode.SESSION_EXPIRED;

export class UnauthenticatedError extends AppError {
  /**
   * @param details for SESSION_REVOKED, `{ reason }` with the session's revocation reason
   *   (e.g. ACCOUNT_SUSPENDED), so the app can tell the person why they were signed out.
   */
  constructor(
    message = 'You need to sign in.',
    code: UnauthenticatedCode = ErrorCode.UNAUTHENTICATED,
    details: unknown = null,
  ) {
    super(401, code, message, details, { 'WWW-Authenticate': 'Bearer' });
  }
}

export class ForbiddenError extends AppError {
  constructor(
    message = 'You do not have permission to do this.',
    code: ErrorCode = ErrorCode.FORBIDDEN,
  ) {
    super(403, code, message);
  }
}

/** The account exists and is signed in, but its status blocks this request. */
export type BlockedAccountStatus = 'PENDING_APPROVAL' | 'REJECTED' | 'SUSPENDED' | 'DEACTIVATED';

const ACCOUNT_STATUS_ERRORS: Record<BlockedAccountStatus, { code: ErrorCode; message: string }> = {
  PENDING_APPROVAL: {
    code: ErrorCode.ACCOUNT_PENDING_APPROVAL,
    message: 'Your account is waiting for approval by the school.',
  },
  REJECTED: {
    code: ErrorCode.ACCOUNT_REJECTED,
    message: 'Your registration was not approved. Please contact the school.',
  },
  SUSPENDED: {
    code: ErrorCode.ACCOUNT_SUSPENDED,
    message: 'Your account is suspended. Please contact the school.',
  },
  DEACTIVATED: {
    code: ErrorCode.ACCOUNT_DEACTIVATED,
    message: 'Your account is deactivated. Please contact the school.',
  },
};

export class AccountNotActiveError extends AppError {
  /**
   * @param reason the admin's reason for a rejection, suspension or deactivation, shown to the
   *   person (users.status_reason). Sent as `details.reason`.
   */
  constructor(
    public readonly accountStatus: BlockedAccountStatus,
    reason?: string | null,
  ) {
    const { code, message } = ACCOUNT_STATUS_ERRORS[accountStatus];
    super(403, code, message, reason ? { reason } : null);
  }
}

export class NotFoundError extends AppError {
  constructor(
    message = 'The requested resource was not found.',
    code: ErrorCode = ErrorCode.NOT_FOUND,
  ) {
    super(404, code, message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code: ErrorCode = ErrorCode.CONFLICT, details: unknown = null) {
    super(409, code, message, details);
  }
}

export class UnprocessableError extends AppError {
  constructor(message: string, code: ErrorCode = ErrorCode.UNPROCESSABLE, details: unknown = null) {
    super(422, code, message, details);
  }
}

export class RateLimitedError extends AppError {
  constructor(retryAfterSeconds: number, message = 'Too many requests. Please try again later.') {
    const retryAfter = Math.max(1, Math.ceil(retryAfterSeconds));
    super(
      429,
      ErrorCode.RATE_LIMITED,
      message,
      { retryAfterSeconds: retryAfter },
      {
        'Retry-After': String(retryAfter),
      },
    );
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(
    message = 'The service is temporarily unavailable. Please try again shortly.',
    retryAfterSeconds?: number,
  ) {
    super(
      503,
      ErrorCode.SERVICE_UNAVAILABLE,
      message,
      null,
      retryAfterSeconds === undefined ? {} : { 'Retry-After': String(retryAfterSeconds) },
    );
  }
}
