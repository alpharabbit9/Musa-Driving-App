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
  courseIdParams,
  coursesQuery,
  createCourseBody,
  createGroupBody,
  enrolBody,
  enrollmentParams,
  enrollmentsQuery,
  groupIdParams,
  groupsQuery,
  removeEnrollmentBody,
  updateCourseBody,
  updateGroupBody,
} from './courses.schemas.js';
import type { CoursesActor, CoursesService } from './courses.service.js';

export interface CoursesRouterDeps {
  courses: CoursesService;
  limiter: RateLimiter;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

/**
 * Every route needs an active account with a full session. Reads are scoped by the policies in
 * groups.policy.ts; changes are for admins only, and also count against the `admin` limit.
 */
function base(deps: CoursesRouterDeps): Router {
  const router = Router();
  router.use(
    ...deps.protect,
    rateLimit(deps.limiter, 'general_authenticated', (req) => ({ user: requireAuth(req).userId })),
  );
  return router;
}

function adminOnly(deps: CoursesRouterDeps): RequestHandler[] {
  return [
    requireRole('ADMIN'),
    rateLimit(deps.limiter, 'admin', (req) => ({
      user: requireAuth(req).userId,
      ip: clientIp(req),
    })),
  ];
}

/** Mounted at /api/v1/courses. */
export function coursesRouter(deps: CoursesRouterDeps): Router {
  const router = base(deps);
  const admin = adminOnly(deps);

  router.get('/', async (req, res) => {
    sendPage(
      res,
      await deps.courses.listCourses(requireAuth(req), parseRequest(req, 'query', coursesQuery)),
    );
  });

  router.post('/', ...admin, async (req, res) => {
    const body = parseRequest(req, 'body', createCourseBody);
    sendData(res, await deps.courses.createCourse(body, actorOf(req, res)), { status: 201 });
  });

  router.get('/:courseId', async (req, res) => {
    const { courseId } = parseRequest(req, 'params', courseIdParams);
    sendData(res, await deps.courses.getCourse(requireAuth(req), courseId));
  });

  router.patch('/:courseId', ...admin, async (req, res) => {
    const { courseId } = parseRequest(req, 'params', courseIdParams);
    const body = parseRequest(req, 'body', updateCourseBody);
    sendData(res, await deps.courses.updateCourse(courseId, body, actorOf(req, res)));
  });

  router.post('/:courseId/archive', ...admin, async (req, res) => {
    const { courseId } = parseRequest(req, 'params', courseIdParams);
    sendData(res, await deps.courses.archiveCourse(courseId, actorOf(req, res)));
  });

  router.post('/:courseId/restore', ...admin, async (req, res) => {
    const { courseId } = parseRequest(req, 'params', courseIdParams);
    sendData(res, await deps.courses.restoreCourse(courseId, actorOf(req, res)));
  });

  return router;
}

/** Mounted at /api/v1/groups. */
export function groupsRouter(deps: CoursesRouterDeps): Router {
  const router = base(deps);
  const admin = adminOnly(deps);

  router.get('/', async (req, res) => {
    sendPage(
      res,
      await deps.courses.listGroups(requireAuth(req), parseRequest(req, 'query', groupsQuery)),
    );
  });

  router.post('/', ...admin, async (req, res) => {
    const body = parseRequest(req, 'body', createGroupBody);
    sendData(res, await deps.courses.createGroup(body, actorOf(req, res)), { status: 201 });
  });

  router.get('/:groupId', async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    sendData(res, await deps.courses.getGroup(requireAuth(req), groupId));
  });

  router.patch('/:groupId', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    const body = parseRequest(req, 'body', updateGroupBody);
    sendData(res, await deps.courses.updateGroup(groupId, body, actorOf(req, res)));
  });

  router.post('/:groupId/archive', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    sendData(res, await deps.courses.archiveGroup(groupId, actorOf(req, res)));
  });

  router.post('/:groupId/restore', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    sendData(res, await deps.courses.restoreGroup(groupId, actorOf(req, res)));
  });

  // Enrolments ------------------------------------------------------------------------------

  router.get('/:groupId/enrollments', async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    const query = parseRequest(req, 'query', enrollmentsQuery);
    sendPage(res, await deps.courses.listEnrollments(requireAuth(req), groupId, query));
  });

  router.post('/:groupId/enrollments', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    const { studentId } = parseRequest(req, 'body', enrolBody);
    const result = await deps.courses.enrol(groupId, studentId, actorOf(req, res));
    sendData(res, result, { status: result.changed ? 201 : 200 });
  });

  router.post('/:groupId/enrollments/:studentId/remove', ...admin, async (req, res) => {
    const { groupId, studentId } = parseRequest(req, 'params', enrollmentParams);
    const { reason } = removeEnrollmentBody.parse(req.body ?? {});
    sendData(
      res,
      await deps.courses.removeEnrollment(groupId, studentId, reason, actorOf(req, res)),
    );
  });

  // Instructor assignments ------------------------------------------------------------------

  router.post('/:groupId/instructors', ...admin, async (req, res) => {
    const { groupId } = parseRequest(req, 'params', groupIdParams);
    const { instructorId } = parseRequest(req, 'body', assignBody);
    const result = await deps.courses.assignInstructor(groupId, instructorId, actorOf(req, res));
    sendData(res, result, { status: result.changed ? 201 : 200 });
  });

  router.post('/:groupId/instructors/:instructorId/remove', ...admin, async (req, res) => {
    const { groupId, instructorId } = parseRequest(req, 'params', assignmentParams);
    sendData(res, await deps.courses.unassignInstructor(groupId, instructorId, actorOf(req, res)));
  });

  return router;
}

/** Mounted at /api/v1/instructor: the instructor's own teaching scope. */
export function instructorRouter(deps: CoursesRouterDeps): Router {
  const router = base(deps);
  router.use(requireRole('INSTRUCTOR'));

  router.get('/groups', async (req, res) => {
    sendData(res, await deps.courses.teachingGroups(requireAuth(req)));
  });

  return router;
}

function actorOf(req: Request, res: Response): CoursesActor {
  return { userId: requireAuth(req).userId, requestId: res.locals['requestId'] as string };
}
