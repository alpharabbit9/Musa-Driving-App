import type { Request, RequestHandler } from 'express';
import type { RoleName } from '../generated/prisma/client.js';
import type { AuthContext } from '../shared/auth/auth-context.js';
import {
  AccountNotActiveError,
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
} from '../shared/errors/app-error.js';
import { ErrorCode } from '../shared/errors/error-codes.js';

/**
 * Authorisation building blocks (AUTHORIZATION.md). Everything here denies by default: no
 * auth context, an unknown role or a missing scope all mean "no".
 *
 * Three layers, applied in order:
 *   1. requireActive()   account state (ACTIVE) and a full session
 *   2. requireRole(...)  broad capability (RBAC)
 *   3. module policies   resource scope: assignment, enrollment, explicit access
 *                        (src/modules/<module>/<module>.policy.ts)
 */

/** The auth context set by `authenticate`. Throws 401 if the route forgot to authenticate. */
export function requireAuth(req: Request): AuthContext {
  if (!req.auth) {
    throw new UnauthenticatedError();
  }
  return req.auth;
}

/**
 * Only ACTIVE accounts with a full session pass (AUTHORIZATION §5). Pending, rejected,
 * suspended and deactivated accounts get a stable code the app can branch on.
 */
export function requireActive(): RequestHandler {
  return (req, _res, next) => {
    const auth = requireAuth(req);
    if (auth.status !== 'ACTIVE') {
      throw new AccountNotActiveError(auth.status);
    }
    if (auth.sessionScope !== 'FULL') {
      // A status-only session from before approval. Signing in again replaces it with a full
      // session (SessionService.signIn).
      throw new UnauthenticatedError(
        'Your account has changed. Please sign in again.',
        ErrorCode.SESSION_REVOKED,
        { reason: 'ACCOUNT_STATUS_CHANGED' },
      );
    }
    next();
  };
}

/**
 * For the few routes a waiting applicant may use (GET /auth/me, registration details): an
 * ACTIVE or PENDING_APPROVAL account, with any session scope. Everyone else is refused with
 * their account-status code.
 */
export function requireSignedIn(): RequestHandler {
  return (req, _res, next) => {
    const auth = requireAuth(req);
    if (auth.status !== 'ACTIVE' && auth.status !== 'PENDING_APPROVAL') {
      throw new AccountNotActiveError(auth.status);
    }
    next();
  };
}

/**
 * Role check with the one deliberate inheritance from plan.md D5: ADMIN can do every
 * instructor job, platform-wide. ADMIN does not imply STUDENT.
 */
export function hasRole(auth: AuthContext, role: RoleName): boolean {
  if (auth.roles.includes(role)) return true;
  return role === 'INSTRUCTOR' && auth.roles.includes('ADMIN');
}

export function isAdmin(auth: AuthContext): boolean {
  return auth.roles.includes('ADMIN');
}

/** Passes if the caller holds at least one of `roles` (ADMIN counts as INSTRUCTOR). */
export function requireRole(...roles: [RoleName, ...RoleName[]]): RequestHandler {
  return (req, _res, next) => {
    const auth = requireAuth(req);
    if (!roles.some((role) => hasRole(auth, role))) {
      throw new ForbiddenError();
    }
    next();
  };
}

/**
 * Turns a policy decision into the right error.
 *
 * - `conceal: true` for reads of a specific record: answer 404, so callers cannot discover
 *   records outside their scope (API_DESIGN §4: "not found or intentionally concealed").
 * - otherwise 403, for actions on a record the caller can already see.
 */
export function assertAllowed(allowed: boolean, options: { conceal?: boolean } = {}): void {
  if (allowed) return;
  throw options.conceal ? new NotFoundError() : new ForbiddenError();
}
