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
  cancelMeetingBody,
  createMeetingBody,
  joinByCodeBody,
  joinMeetingBody,
  meetingIdParams,
  meetingsQuery,
  updateMeetingBody,
} from './meetings.schemas.js';
import type { MeetingsActor, MeetingsService } from './meetings.service.js';
import {
  muteBody,
  participantParams,
  participantPermissionsBody,
  removeParticipantBody,
} from './moderation.schemas.js';
import type { ModerationService } from './moderation.service.js';

export interface MeetingsRouterDeps {
  meetings: MeetingsService;
  moderation: ModerationService;
  limiter: RateLimiter;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

/**
 * Mounted at /api/v1/meetings. Every route needs an active account with a full session.
 * Changes need the INSTRUCTOR role (admins count, D5); the service then checks the meeting's
 * group is in the caller's scope. Revoking a join code is admin-only (ADR-007).
 */
export function meetingsRouter(deps: MeetingsRouterDeps): Router {
  const router = Router();
  router.use(
    ...deps.protect,
    rateLimit(deps.limiter, 'general_authenticated', (req) => ({ user: requireAuth(req).userId })),
  );
  const teacher = requireRole('INSTRUCTOR');

  router.get('/', async (req, res) => {
    sendPage(
      res,
      await deps.meetings.listMeetings(requireAuth(req), parseRequest(req, 'query', meetingsQuery)),
    );
  });

  router.post('/', teacher, async (req, res) => {
    const body = parseRequest(req, 'body', createMeetingBody);
    sendData(res, await deps.meetings.createMeeting(requireAuth(req), body, actorOf(req, res)), {
      status: 201,
    });
  });

  // Joining with only a code or link (Phase 13). Before the /:meetingId routes.
  router.post(
    '/join-by-code',
    rateLimit(deps.limiter, 'join_by_code', (req) => ({
      user: requireAuth(req).userId,
      ip: clientIp(req),
    })),
    async (req, res) => {
      const { code } = parseRequest(req, 'body', joinByCodeBody);
      sendData(
        res,
        await deps.meetings.joinByCode(requireAuth(req), code, {
          ip: clientIp(req),
          requestId: res.locals['requestId'] as string,
        }),
      );
    },
  );

  router.get('/:meetingId', async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    sendData(res, await deps.meetings.getMeeting(requireAuth(req), meetingId));
  });

  router.patch('/:meetingId', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    const body = parseRequest(req, 'body', updateMeetingBody);
    sendData(
      res,
      await deps.meetings.updateMeeting(requireAuth(req), meetingId, body, actorOf(req, res)),
    );
  });

  router.post('/:meetingId/start', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    sendData(res, await deps.meetings.startMeeting(requireAuth(req), meetingId, actorOf(req, res)));
  });

  router.post('/:meetingId/end', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    sendData(res, await deps.meetings.endMeeting(requireAuth(req), meetingId, actorOf(req, res)));
  });

  router.post('/:meetingId/cancel', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    const { reason } = cancelMeetingBody.parse(req.body ?? {});
    sendData(
      res,
      await deps.meetings.cancelMeeting(requireAuth(req), meetingId, reason, actorOf(req, res)),
    );
  });

  // Host controls (Phase 11) ------------------------------------------------------------------
  // The service checks that the caller is a host of this class.

  router.get('/:meetingId/controls', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    sendData(res, await deps.moderation.controls(requireAuth(req), meetingId));
  });

  router.post('/:meetingId/lock', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    sendData(
      res,
      await deps.moderation.setLocked(requireAuth(req), meetingId, true, actorOf(req, res)),
    );
  });

  router.post('/:meetingId/unlock', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    sendData(
      res,
      await deps.moderation.setLocked(requireAuth(req), meetingId, false, actorOf(req, res)),
    );
  });

  router.post('/:meetingId/mute-all', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    sendData(res, await deps.moderation.muteAll(requireAuth(req), meetingId, actorOf(req, res)));
  });

  router.post('/:meetingId/participants/:userId/mute', teacher, async (req, res) => {
    const { meetingId, userId } = parseRequest(req, 'params', participantParams);
    const { source } = muteBody.parse(req.body ?? {});
    sendData(
      res,
      await deps.moderation.mute(requireAuth(req), meetingId, userId, source, actorOf(req, res)),
    );
  });

  router.patch('/:meetingId/participants/:userId/permissions', teacher, async (req, res) => {
    const { meetingId, userId } = parseRequest(req, 'params', participantParams);
    const body = parseRequest(req, 'body', participantPermissionsBody);
    sendData(
      res,
      await deps.moderation.setPermissions(
        requireAuth(req),
        meetingId,
        userId,
        body,
        actorOf(req, res),
      ),
    );
  });

  router.post('/:meetingId/participants/:userId/remove', teacher, async (req, res) => {
    const { meetingId, userId } = parseRequest(req, 'params', participantParams);
    const body = removeParticipantBody.parse(req.body ?? {});
    sendData(
      res,
      await deps.moderation.remove(requireAuth(req), meetingId, userId, body, actorOf(req, res)),
    );
  });

  router.post('/:meetingId/participants/:userId/unban', teacher, async (req, res) => {
    const { meetingId, userId } = parseRequest(req, 'params', participantParams);
    sendData(
      res,
      await deps.moderation.unban(requireAuth(req), meetingId, userId, actorOf(req, res)),
    );
  });

  // Join codes ------------------------------------------------------------------------------

  router.get('/:meetingId/join-code', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    res.set('Cache-Control', 'no-store');
    sendData(res, await deps.meetings.getJoinCode(requireAuth(req), meetingId));
  });

  router.post('/:meetingId/join-codes', teacher, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    sendData(
      res,
      await deps.meetings.rotateJoinCode(requireAuth(req), meetingId, actorOf(req, res)),
      { status: 201 },
    );
  });

  router.post('/:meetingId/join-codes/revoke', requireRole('ADMIN'), async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', meetingIdParams);
    sendData(
      res,
      await deps.meetings.revokeJoinCode(requireAuth(req), meetingId, actorOf(req, res)),
    );
  });

  // Join eligibility ------------------------------------------------------------------------

  router.post(
    '/:meetingId/join',
    rateLimit(deps.limiter, 'meeting_join', (req) => ({
      user: requireAuth(req).userId,
      meeting: String(req.params['meetingId'] ?? ''),
      ip: clientIp(req),
    })),
    async (req, res) => {
      const { meetingId } = parseRequest(req, 'params', meetingIdParams);
      const { code } = joinMeetingBody.parse(req.body ?? {});
      sendData(
        res,
        await deps.meetings.checkJoin(requireAuth(req), meetingId, code, {
          ip: clientIp(req),
          requestId: res.locals['requestId'] as string,
        }),
      );
    },
  );

  return router;
}

function actorOf(req: Request, res: Response): MeetingsActor {
  return { userId: requireAuth(req).userId, requestId: res.locals['requestId'] as string };
}
