import type { Request, RequestHandler } from 'express';
import type { AppLogger } from '../infrastructure/logger/logger.js';
import type { AccessTokenClaims } from '../shared/auth/access-token.js';
import type { AuthContext } from '../shared/auth/auth-context.js';
import type { SessionLoader } from '../shared/auth/session-loader.js';
import { allowedOnWebsite } from '../shared/auth/website-access.js';
import { ForbiddenError, UnauthenticatedError } from '../shared/errors/app-error.js';
import { ErrorCode } from '../shared/errors/error-codes.js';
import { SecurityEventType, type SecurityEventInput } from '../shared/security/security-events.js';
import { clientIp } from '../infrastructure/rate-limit/rate-limiter.js';
import { requireActive } from './authorize.js';

export interface AuthenticateDeps {
  tokens: { verify(token: string): Promise<AccessTokenClaims> };
  sessions: SessionLoader;
  logger: AppLogger;
  /** Persists a security event (rare signals only). */
  recordSecurityEvent: (event: SecurityEventInput) => Promise<void>;
  now?: () => Date;
}

const BEARER = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i;

function bearerToken(req: Request): string | null {
  const header = req.get('authorization');
  if (!header) return null;
  const match = BEARER.exec(header.trim());
  if (!match?.[1]) {
    throw new UnauthenticatedError('Your sign-in is not valid.', ErrorCode.TOKEN_INVALID);
  }
  return match[1];
}

/**
 * `authenticate`: verify the access token, then load the session it names and the account
 * behind it from PostgreSQL (ADR-006). The session row is the authority, so sign-out, admin
 * revocation and suspension take effect on the very next request.
 *
 * On the website, everyone except admins can only join and run classes (ADR-011).
 *
 * Sets `req.auth`. It does NOT check the account status or role: chain `requireActive()` and
 * `requireRole()` (or use `protect()`, which does the first for you).
 */
export function authenticate(deps: AuthenticateDeps): RequestHandler {
  const now = deps.now ?? (() => new Date());

  return async (req, res, next) => {
    const token = bearerToken(req);
    if (!token) {
      throw new UnauthenticatedError();
    }
    const claims = await deps.tokens.verify(token);
    const session = await deps.sessions.load(claims.sessionId);

    // An unknown id and a revoked session get the same code. A revoked session also says why,
    // so the app can explain (suspended, signed out by an admin, ...).
    if (!session || session.revokedAt) {
      throw new UnauthenticatedError(
        'You have been signed out. Please sign in again.',
        ErrorCode.SESSION_REVOKED,
        session?.revocationReason ? { reason: session.revocationReason } : null,
      );
    }
    if (session.userId !== claims.userId) {
      // A correctly signed token naming someone else's session: a leaked signing key or a
      // serious bug. Refuse, and record it for review.
      await deps
        .recordSecurityEvent({
          type: SecurityEventType.SESSION_TOKEN_MISMATCH,
          severity: 'CRITICAL',
          userId: session.userId,
          sessionId: session.id,
          ip: clientIp(req),
          requestId: res.locals.requestId as string,
          metadata: { tokenUserId: claims.userId },
        })
        .catch((err: unknown) => {
          deps.logger.error({ err }, 'Could not record security event');
        });
      throw new UnauthenticatedError('Your sign-in is not valid.', ErrorCode.TOKEN_INVALID);
    }
    if (session.expiresAt.getTime() <= now().getTime()) {
      throw new UnauthenticatedError(
        'Your session has expired. Please sign in again.',
        ErrorCode.SESSION_EXPIRED,
      );
    }

    const auth: AuthContext = {
      userId: session.userId,
      sessionId: session.id,
      sessionScope: session.scope,
      status: session.user.status,
      roles: session.user.roles,
    };
    req.auth = auth;
    if (
      session.client === 'WEB' &&
      !auth.roles.includes('ADMIN') &&
      !allowedOnWebsite(req.method, req.originalUrl)
    ) {
      throw new ForbiddenError(
        'Use the Musa Theory app for this. The website is for joining classes.',
      );
    }
    next();
  };
}

/**
 * The default guard for protected routers: signed in, with an ACTIVE account and a full
 * session. Deny by default: mount it on a router and add `requireRole()` per route.
 *
 *   router.use(protect(authDeps));
 */
export function protect(deps: AuthenticateDeps): RequestHandler[] {
  return [authenticate(deps), requireActive()];
}
