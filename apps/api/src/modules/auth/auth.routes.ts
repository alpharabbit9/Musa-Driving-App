import { Router, type RequestHandler } from 'express';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  clientIp,
  rateLimit,
  type RateLimiter,
} from '../../infrastructure/rate-limit/rate-limiter.js';
import { requireAuth, requireSignedIn } from '../../middleware/authorize.js';
import { parseRequest } from '../../middleware/validate.js';
import { sendData } from '../../shared/http/response.js';
import type { AdminPrivacyService } from '../admin/admin-privacy.service.js';
import type { UsersService } from '../users/users.service.js';
import {
  otpRequestBody,
  otpVerifyBody,
  refreshBody,
  registrationUpdateBody,
} from './auth.schemas.js';
import { loadMe } from './me.js';
import type { OtpService } from './otp.service.js';
import type { IssuedTokens, SessionService } from './session.service.js';
import { webAuthRouter } from './web-auth.routes.js';

export interface AuthRouterDeps {
  db: Database;
  otp: OtpService;
  sessions: SessionService;
  users: UsersService;
  privacy: Pick<AdminPrivacyService, 'deleteOwnAccount'>;
  limiter: RateLimiter;
  /** `authenticate(...)`: token → session → account. No status check. */
  authenticate: RequestHandler;
  /** The join website's origin. Without it there are no website routes. */
  webOrigin?: string | undefined;
}

/** Mounted at /api/v1/auth. */
export function authRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const requestId = (res: { locals: Record<string, unknown> }) => res.locals['requestId'] as string;

  if (deps.webOrigin) {
    router.use(
      '/web',
      webAuthRouter({
        db: deps.db,
        otp: deps.otp,
        sessions: deps.sessions,
        origin: deps.webOrigin,
      }),
    );
  }

  // Public, rate-limited inside the service (the phone number must be normalised first).
  router.post('/otp/request', async (req, res) => {
    const body = parseRequest(req, 'body', otpRequestBody);
    const challenge = await deps.otp.request({ phone: body.phone, ip: clientIp(req) });
    sendData(res, challenge);
  });

  router.post('/otp/verify', async (req, res) => {
    const body = parseRequest(req, 'body', otpVerifyBody);
    const { phoneE164 } = await deps.otp.verify({
      challengeId: body.challengeId,
      code: body.code,
      ip: clientIp(req),
      requestId: requestId(res),
    });
    const result = await deps.sessions.signIn({ phoneE164, device: body.device });
    sendData(res, { newAccount: result.newAccount, tokens: tokens(result.tokens), me: result.me });
  });

  router.post('/session/refresh', async (req, res) => {
    const body = parseRequest(req, 'body', refreshBody);
    const issued = await deps.sessions.refresh({
      refreshToken: body.refreshToken,
      ip: clientIp(req),
      requestId: requestId(res),
    });
    sendData(res, tokens(issued));
  });

  // Any signed-in session may sign itself out, whatever the account status.
  router.post('/logout', deps.authenticate, async (req, res) => {
    await deps.sessions.logout(requireAuth(req).sessionId);
    res.status(204).end();
  });

  const perUser = rateLimit(deps.limiter, 'general_authenticated', (req) => ({
    user: requireAuth(req).userId,
  }));
  const perSession = rateLimit(deps.limiter, 'registration_status', (req) => ({
    session: requireAuth(req).sessionId,
    ip: clientIp(req),
  }));

  router.get('/me', deps.authenticate, requireSignedIn(), perUser, async (req, res) => {
    sendData(res, await loadMe(deps.db, requireAuth(req)));
  });

  // Students and applicants only; staff accounts are closed by an admin. Can't be undone.
  router.delete('/me', deps.authenticate, requireSignedIn(), perUser, async (req, res) => {
    await deps.privacy.deleteOwnAccount(requireAuth(req).userId, requestId(res));
    res.status(204).end();
  });

  // Readable by any live session, so a waiting applicant learns the outcome.
  router.get('/registration-status', deps.authenticate, perSession, async (req, res) => {
    sendData(res, await deps.users.getRegistrationStatus(requireAuth(req).userId));
  });

  router.patch(
    '/registration',
    deps.authenticate,
    requireSignedIn(),
    perSession,
    async (req, res) => {
      const body = parseRequest(req, 'body', registrationUpdateBody);
      sendData(
        res,
        await deps.users.setRegistrationName(requireAuth(req).userId, body.name, requestId(res)),
      );
    },
  );

  return router;
}

function tokens(issued: IssuedTokens) {
  return { tokenType: 'Bearer' as const, ...issued };
}
