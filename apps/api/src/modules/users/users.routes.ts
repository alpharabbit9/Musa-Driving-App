import { Router, type RequestHandler } from 'express';
import { rateLimit, type RateLimiter } from '../../infrastructure/rate-limit/rate-limiter.js';
import { requireAuth } from '../../middleware/authorize.js';
import { parseRequest } from '../../middleware/validate.js';
import { sendData } from '../../shared/http/response.js';
import { profileUpdateBody } from '../auth/auth.schemas.js';
import type { UsersService } from './users.service.js';

export interface UsersRouterDeps {
  users: UsersService;
  limiter: RateLimiter;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

/** Mounted at /api/v1/users. Deny by default: every route needs an active account. */
export function usersRouter(deps: UsersRouterDeps): Router {
  const router = Router();
  router.use(
    ...deps.protect,
    rateLimit(deps.limiter, 'general_authenticated', (req) => ({ user: requireAuth(req).userId })),
  );

  router.get('/me', async (req, res) => {
    sendData(res, await deps.users.getProfile(requireAuth(req).userId));
  });

  router.patch('/me', async (req, res) => {
    const body = parseRequest(req, 'body', profileUpdateBody);
    sendData(
      res,
      await deps.users.updateProfile(
        requireAuth(req).userId,
        { name: body.name },
        res.locals['requestId'] as string,
      ),
    );
  });

  return router;
}
