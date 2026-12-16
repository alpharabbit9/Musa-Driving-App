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
  assignBody,
  assignmentParams,
  createGroupBody,
  enrolBody,
  enrollmentParams,
  enrollmentsQuery,
  groupIdParams,
  groupsQuery,
  removeEnrollmentBody,
  updateGroupBody,
} from './groups.schemas.js';
import type { GroupsActor, GroupsService } from './groups.service.js';

export interface GroupsRouterDeps {
  groups: GroupsService;
  limiter: RateLimiter;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

/**
 * Every route needs an active account with a full session. Reads are scoped by the policies in
 * groups.policy.ts; changes are for admins only, and also count against the `admin` limit.
 */
function base(deps: GroupsRouterDeps): Router {
  const router = Router();
  router.use(
    ...deps.protect,
    rateLimit(deps.limiter, 'general_authenticated', (req) => ({ user: requireAuth(req).userId })),
  );
  return router;
}

function adminOnly(deps: GroupsRouterDeps): RequestHandler[] {
  return [
    requireRole('ADMIN'),
    rateLimit(deps.limiter, 'admin', (req) => ({
      user: requireAuth(req).userId,
      ip: clientIp(req),
    })),
  ];
}

/** Mounted at /api/v1/groups. */
export function groupsRouter(deps: GroupsRouterDeps): Router {
  const router = base(deps);
  const admin = adminOnly(deps);

  router.get('/', async (req, res) => {
    sendPage(
      res,
      await deps.groups.listGroups(requireAuth(req), parseRequest(req, 'query', groupsQuery)),
    );
  });

  router.post('/', ...admin, async (req, res) => {
    const body = parseRequest(req, 'body', createGroupBody);
    sendData(res, await deps.groups.createGroup(body, actorOf(req, res)), { status: 201 });
  });

  router.get('/:groupId', async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    sendData(res, await deps.groups.getGroup(requireAuth(req), groupId));
  });

  router.patch('/:groupId', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    const body = parseRequest(req, 'body', updateGroupBody);
    sendData(res, await deps.groups.updateGroup(groupId, body, actorOf(req, res)));
  });

  router.post('/:groupId/archive', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    sendData(res, await deps.groups.archiveGroup(groupId, actorOf(req, res)));
  });

  router.post('/:groupId/restore', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    sendData(res, await deps.groups.restoreGroup(groupId, actorOf(req, res)));
  });

  // Enrolments ------------------------------------------------------------------------------

  router.get('/:groupId/enrollments', async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    const query = parseRequest(req, 'query', enrollmentsQuery);
    sendPage(res, await deps.groups.listEnrollments(requireAuth(req), groupId, query));
  });

  router.post('/:groupId/enrollments', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    const { studentId } = parseRequest(req, 'body', enrolBody);
    const result = await deps.groups.enrol(groupId, studentId, actorOf(req, res));
    sendData(res, result, { status: result.changed ? 201 : 200 });
  });

  router.post('/:groupId/enrollments/:studentId/remove', ...admin, async (req, res) => {
    const { groupId, studentId } = parseRequest(req, 'params', enrollmentParams);
    const { reason } = removeEnrollmentBody.parse(req.body ?? {});
    sendData(
      res,
      await deps.groups.removeEnrollment(groupId, studentId, reason, actorOf(req, res)),
    );
  });

  // Instructor assignments ------------------------------------------------------------------

  router.post('/:groupId/instructors', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    const { instructorId } = parseRequest(req, 'body', assignBody);
    const result = await deps.groups.assignInstructor(groupId, instructorId, actorOf(req, res));
    sendData(res, result, { status: result.changed ? 201 : 200 });
  });

  router.post('/:groupId/instructors/:instructorId/remove', ...admin, async (req, res) => {
    const { groupId, instructorId } = parseRequest(req, 'params', assignmentParams);
    sendData(res, await deps.groups.unassignInstructor(groupId, instructorId, actorOf(req, res)));
  });

  return router;
}

/** Mounted at /api/v1/instructor: the instructor's own teaching scope. */
export function instructorRouter(deps: GroupsRouterDeps): Router {
  const router = base(deps);
  router.use(requireRole('INSTRUCTOR'));

  router.get('/groups', async (req, res) => {
    sendData(res, await deps.groups.teachingGroups(requireAuth(req)));
  });

  return router;
}

function actorOf(req: Request, res: Response): GroupsActor {
  return { userId: requireAuth(req).userId, requestId: res.locals['requestId'] as string };
}
