import { Router, type CookieOptions, type Request, type RequestHandler } from 'express';
import type { Database } from '../../infrastructure/database/prisma.js';
import { clientIp } from '../../infrastructure/rate-limit/rate-limiter.js';
import { parseRequest } from '../../middleware/validate.js';
import { REFRESH_TOKEN_PATTERN } from '../../shared/auth/refresh-token.js';
import { AppError, ForbiddenError, UnauthenticatedError } from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { sendData } from '../../shared/http/response.js';
import { webVerifyBody } from './auth.schemas.js';
import { loadMe } from './me.js';
import type { OtpService } from './otp.service.js';
import type { SessionService } from './session.service.js';

/**
 * Sign-in for the join website (ADR-006 amendment), mounted at /api/v1/auth/web.
 *
 * The refresh token lives only in a cookie no script can read, sent only to these routes and only
 * from the website itself. The page keeps its 15-minute access token in memory and uses the rest
 * of the API with it like the app does.
 *
 * A cookie is sent by the browser on its own, so every route here also needs two things another
 * site can't produce: the website's exact Origin and a custom header.
 */

export const WEB_COOKIE = 'musa_web_session';
export const WEB_COOKIE_PATH = '/api/v1/auth/web';
export const WEB_HEADER = 'x-musa-web';

export interface WebAuthRouterDeps {
  db: Database;
  otp: OtpService;
  sessions: SessionService;
  /** The website's origin, e.g. https://join.example.org. */
  origin: string;
}

const cookieOptions: CookieOptions = {
  httpOnly: true,
  // Browsers treat http://localhost as secure, so this also works in development.
  secure: true,
  sameSite: 'strict',
  path: WEB_COOKIE_PATH,
};

export function webAuthRouter(deps: WebAuthRouterDeps): Router {
  const router = Router();
  router.use(fromWebsiteOnly(deps.origin));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/verify', async (req, res) => {
    const body = parseRequest(req, 'body', webVerifyBody);
    const { phoneE164 } = await deps.otp.verify({
      challengeId: body.challengeId,
      code: body.code,
      ip: clientIp(req),
      requestId: res.locals['requestId'] as string,
    });
    const result = await deps.sessions.signIn({
      phoneE164,
      client: 'WEB',
      device: { platform: 'WEB', model: body.browser, osVersion: body.system },
    });
    res.cookie(WEB_COOKIE, result.tokens.refreshToken, {
      ...cookieOptions,
      expires: result.tokens.refreshTokenExpiresAt,
    });
    sendData(res, {
      newAccount: result.newAccount,
      accessToken: result.tokens.accessToken,
      accessTokenExpiresAt: result.tokens.accessTokenExpiresAt,
      me: result.me,
    });
  });

  router.post('/refresh', async (req, res) => {
    const token = cookieToken(req);
    if (!token) throw new UnauthenticatedError();
    try {
      const refreshed = await deps.sessions.refreshWeb({ refreshToken: token, ip: clientIp(req) });
      sendData(res, {
        accessToken: refreshed.accessToken,
        accessTokenExpiresAt: refreshed.accessTokenExpiresAt,
        me: await loadMe(deps.db, refreshed),
      });
    } catch (err) {
      // The session is over: stop sending a cookie that can't work again.
      if (err instanceof AppError && (err.status === 401 || err.status === 403)) {
        res.clearCookie(WEB_COOKIE, cookieOptions);
      }
      throw err;
    }
  });

  // By cookie, so it works after the access token has expired. Safe to call twice.
  router.post('/logout', async (req, res) => {
    const token = cookieToken(req);
    if (token) await deps.sessions.logoutWeb(token);
    res.clearCookie(WEB_COOKIE, cookieOptions);
    res.status(204).end();
  });

  return router;
}

function fromWebsiteOnly(origin: string): RequestHandler {
  return (req, _res, next) => {
    if (req.get('origin') !== origin || req.get(WEB_HEADER) !== '1') {
      throw new ForbiddenError(
        'This can only be used from the join website.',
        ErrorCode.ORIGIN_NOT_ALLOWED,
      );
    }
    next();
  };
}

function cookieToken(req: Request): string | null {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=', 2);
    if (name === WEB_COOKIE && value && REFRESH_TOKEN_PATTERN.test(value)) return value;
  }
  return null;
}
