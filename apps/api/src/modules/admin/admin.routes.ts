import { Router, type Request, type RequestHandler, type Response } from 'express';
import {
  clientIp,
  rateLimit,
  type RateLimiter,
} from '../../infrastructure/rate-limit/rate-limiter.js';
import { requireAuth, requireRole } from '../../middleware/authorize.js';
import { parseRequest } from '../../middleware/validate.js';
import { sendData, sendPage } from '../../shared/http/response.js';
import {
  announcementIdParams,
  announcementsQuery,
  createAnnouncementBody,
  updateSettingsBody,
} from './admin-notifications.schemas.js';
import type { AdminNotificationsService } from './admin-notifications.service.js';
import type { AdminPrivacyService } from './admin-privacy.service.js';
import type { AdminReportsService } from './admin-reports.service.js';
import type { AdminSessionsService } from './admin-sessions.service.js';
import type { AdminActor, AdminUsersService } from './admin-users.service.js';
import {
  auditLogsQuery,
  createUserBody,
  registrationsQuery,
  rejectBody,
  sessionIdParams,
  sessionsQuery,
  statusChangeBody,
  updateUserBody,
  userIdParams,
  userRoleParams,
  userSessionsQuery,
  usersQuery,
} from './admin.schemas.js';

export interface AdminRouterDeps {
  users: AdminUsersService;
  sessions: AdminSessionsService;
  reports: AdminReportsService;
  notifications: AdminNotificationsService;
  privacy: AdminPrivacyService;
  limiter: RateLimiter;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

/**
 * Mounted at /api/v1/admin. Deny by default: every route needs an active account with the
 * ADMIN role (checked against the database on each request, so a removed role or a
 * suspension applies immediately).
 */
export function adminRouter(deps: AdminRouterDeps): Router {
  const router = Router();
  router.use(
    ...deps.protect,
    requireRole('ADMIN'),
    rateLimit(deps.limiter, 'admin', (req) => ({
      user: requireAuth(req).userId,
      ip: clientIp(req),
    })),
  );

  // Dashboard (A1) ----------------------------------------------------------------------------

  router.get('/dashboard', async (_req, res) => {
    sendData(res, await deps.reports.dashboard());
  });

  // Registrations (A14) -----------------------------------------------------------------------

  router.get('/registrations', async (req, res) => {
    sendPage(
      res,
      await deps.users.listRegistrations(parseRequest(req, 'query', registrationsQuery)),
    );
  });

  router.post('/registrations/:userId/approve', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    sendData(res, await deps.users.approve(userId, actorOf(req, res)));
  });

  router.post('/registrations/:userId/reject', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    const { reason } = rejectBody.parse(req.body ?? {});
    sendData(res, await deps.users.reject(userId, reason, actorOf(req, res)));
  });

  // Users (A2, A3, A15) -----------------------------------------------------------------------

  router.get('/users', async (req, res) => {
    sendPage(res, await deps.users.listUsers(parseRequest(req, 'query', usersQuery)));
  });

  router.post('/users', async (req, res) => {
    const body = parseRequest(req, 'body', createUserBody);
    sendData(res, await deps.users.createUser(body, actorOf(req, res)), { status: 201 });
  });

  router.get('/users/:userId', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    sendData(res, await deps.users.getUser(userId));
  });

  router.patch('/users/:userId', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    const body = parseRequest(req, 'body', updateUserBody);
    sendData(res, await deps.users.updateUser(userId, body, actorOf(req, res)));
  });

  router.post('/users/:userId/suspend', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    const { reason } = statusChangeBody.parse(req.body ?? {});
    sendData(res, await deps.users.suspend(userId, reason, actorOf(req, res)));
  });

  router.post('/users/:userId/reactivate', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    sendData(res, await deps.users.reactivate(userId, actorOf(req, res)));
  });

  router.post('/users/:userId/deactivate', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    const { reason } = statusChangeBody.parse(req.body ?? {});
    sendData(res, await deps.users.deactivate(userId, reason, actorOf(req, res)));
  });

  // UK GDPR (plan.md Phase 8): subject access export and erasure.
  router.get('/users/:userId/export', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    const data = await deps.privacy.exportUser(userId, actorOf(req, res));
    // Personal data: never cached by a proxy or the phone's HTTP cache.
    res.set('Cache-Control', 'no-store');
    sendData(res, data);
  });

  router.post('/users/:userId/erase', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    const result = await deps.privacy.eraseUser(userId, actorOf(req, res));
    sendData(res, { changed: result.erased, user: await deps.users.getUser(userId) });
  });

  router.put('/users/:userId/roles/:role', async (req, res) => {
    const { userId, role } = parseRequest(req, 'params', userRoleParams);
    sendData(res, await deps.users.assignRole(userId, role, actorOf(req, res)));
  });

  router.delete('/users/:userId/roles/:role', async (req, res) => {
    const { userId, role } = parseRequest(req, 'params', userRoleParams);
    sendData(res, await deps.users.removeRole(userId, role, actorOf(req, res)));
  });

  // Sessions (A8) -----------------------------------------------------------------------------

  router.get('/users/:userId/sessions', async (req, res) => {
    const { userId } = parseRequest(req, 'params', userIdParams);
    const query = parseRequest(req, 'query', userSessionsQuery);
    sendPage(res, await deps.sessions.listUserSessions(userId, query));
  });

  router.get('/sessions', async (req, res) => {
    sendPage(res, await deps.sessions.listSessions(parseRequest(req, 'query', sessionsQuery)));
  });

  router.post('/sessions/:sessionId/revoke', async (req, res) => {
    const { sessionId } = parseRequest(req, 'params', sessionIdParams);
    sendData(res, await deps.sessions.revoke(sessionId, actorOf(req, res)));
  });

  // Activity log (A6) -------------------------------------------------------------------------

  router.get('/audit-logs', async (req, res) => {
    sendPage(res, await deps.reports.auditLogs(parseRequest(req, 'query', auditLogsQuery)));
  });

  // Announcements and delivery status (A7) ----------------------------------------------------

  router.get('/notifications/summary', async (_req, res) => {
    sendData(res, await deps.notifications.summary());
  });

  router.get('/announcements', async (req, res) => {
    sendPage(
      res,
      await deps.notifications.listAnnouncements(parseRequest(req, 'query', announcementsQuery)),
    );
  });

  router.post('/announcements', async (req, res) => {
    const body = parseRequest(req, 'body', createAnnouncementBody);
    sendData(res, await deps.notifications.createAnnouncement(body, actorOf(req, res)), {
      status: 201,
    });
  });

  router.get('/announcements/:announcementId', async (req, res) => {
    const { announcementId } = parseRequest(req, 'params', announcementIdParams);
    sendData(res, await deps.notifications.getAnnouncement(announcementId));
  });

  // Platform settings (A5) --------------------------------------------------------------------

  router.get('/settings', async (_req, res) => {
    sendData(res, await deps.notifications.getSettings());
  });

  router.patch('/settings', async (req, res) => {
    const body = parseRequest(req, 'body', updateSettingsBody);
    sendData(res, await deps.notifications.updateSettings(body, actorOf(req, res)));
  });

  return router;
}

function actorOf(req: Request, res: Response): AdminActor {
  const auth = requireAuth(req);
  return {
    userId: auth.userId,
    sessionId: auth.sessionId,
    requestId: res.locals['requestId'] as string,
  };
}
