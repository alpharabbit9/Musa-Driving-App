import { Router, type RequestHandler } from 'express';
import { rateLimit, type RateLimiter } from '../../infrastructure/rate-limit/rate-limiter.js';
import { requireAuth, requireSignedIn } from '../../middleware/authorize.js';
import { parseRequest } from '../../middleware/validate.js';
import { sendData } from '../../shared/http/response.js';
import {
  notificationIdParams,
  notificationsQuery,
  pushTokenBody,
  unregisterPushTokenBody,
  updatePreferencesBody,
} from './notifications.schemas.js';
import type { NotificationsService } from './notifications.service.js';

export interface NotificationsRouterDeps {
  notifications: NotificationsService;
  limiter: RateLimiter;
  /** `authenticate(...)` alone: any live session. */
  authenticate: RequestHandler;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

/**
 * Mounted at /api/v1/notifications (plan.md Phase 7).
 *
 * Push tokens accept any signed-in session of an active or waiting account, so someone waiting
 * for approval gets the "You're approved" push. Everything else needs an active account.
 */
export function notificationsRouter(deps: NotificationsRouterDeps): Router {
  const router = Router();
  const perUser = rateLimit(deps.limiter, 'general_authenticated', (req) => ({
    user: requireAuth(req).userId,
  }));

  // Push tokens -------------------------------------------------------------------------------

  router.post('/push-tokens', deps.authenticate, requireSignedIn(), perUser, async (req, res) => {
    const body = parseRequest(req, 'body', pushTokenBody);
    sendData(res, await deps.notifications.registerPushToken(requireAuth(req), body));
  });

  router.post(
    '/push-tokens/unregister',
    deps.authenticate,
    requireSignedIn(),
    perUser,
    async (req, res) => {
      const { token } = parseRequest(req, 'body', unregisterPushTokenBody);
      await deps.notifications.unregisterPushToken(requireAuth(req), token);
      res.status(204).end();
    },
  );

  // Everything below needs an active account ------------------------------------------------

  router.use(...deps.protect, perUser);

  router.get('/', async (req, res) => {
    const { page, unread } = await deps.notifications.list(
      requireAuth(req),
      parseRequest(req, 'query', notificationsQuery),
    );
    sendData(res, page.items, { meta: { ...page.meta, unread } });
  });

  router.get('/unread-count', async (req, res) => {
    sendData(res, { unread: await deps.notifications.unreadCount(requireAuth(req)) });
  });

  router.post('/read-all', async (req, res) => {
    sendData(res, await deps.notifications.markAllRead(requireAuth(req)));
  });

  router.get('/preferences', async (req, res) => {
    sendData(res, await deps.notifications.preferences(requireAuth(req)));
  });

  router.patch('/preferences', async (req, res) => {
    const body = parseRequest(req, 'body', updatePreferencesBody);
    sendData(res, await deps.notifications.updatePreferences(requireAuth(req), body));
  });

  router.post('/:notificationId/read', async (req, res) => {
    const { notificationId } = parseRequest(req, 'params', notificationIdParams);
    sendData(res, await deps.notifications.markRead(requireAuth(req), notificationId));
  });

  return router;
}
