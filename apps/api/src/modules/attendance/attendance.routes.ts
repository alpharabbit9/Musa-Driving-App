import { Router, type Request, type RequestHandler, type Response } from 'express';
import {
  clientIp,
  rateLimit,
  type RateLimiter,
} from '../../infrastructure/rate-limit/rate-limiter.js';
import { requireAuth, requireRole } from '../../middleware/authorize.js';
import { parseRequest } from '../../middleware/validate.js';
import { sendData, sendPage } from '../../shared/http/response.js';
import type { MeetingsActor } from '../meetings/meetings.service.js';
import {
  addAttendanceBody,
  attendanceHistoryQuery,
  attendanceIdParams,
  attendanceMeetingParams,
  attendanceMeetingsQuery,
  attendancePersonParams,
  attendanceStudentParams,
  correctAttendanceBody,
} from './attendance.schemas.js';
import type { AttendanceService } from './attendance.service.js';

export interface AttendanceRouterDeps {
  attendance: AttendanceService;
  limiter: RateLimiter;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

/**
 * Attendance (plan.md Phase 11), mounted at /api/v1 before the other modules. Each route carries
 * its own guards, because the paths sit beside other modules' (API_DESIGN §3). The service checks
 * which classes and students the caller may see.
 */
export function attendanceRouter(deps: AttendanceRouterDeps): Router {
  const router = Router();
  const signedIn = [
    ...deps.protect,
    rateLimit(deps.limiter, 'general_authenticated', (req) => ({ user: requireAuth(req).userId })),
  ];
  const teacher = [...signedIn, requireRole('INSTRUCTOR', 'ADMIN')];
  const admin = [
    ...deps.protect,
    requireRole('ADMIN'),
    rateLimit(deps.limiter, 'admin', (req) => ({
      user: requireAuth(req).userId,
      ip: clientIp(req),
    })),
  ];

  router.get('/users/me/attendance', ...signedIn, async (req, res) => {
    const query = parseRequest(req, 'query', attendanceHistoryQuery);
    const { history, meta } = await deps.attendance.mine(requireAuth(req), query);
    sendData(res, history, { meta: { ...meta } });
  });

  router.get('/attendance/meetings', ...teacher, async (req, res) => {
    const query = parseRequest(req, 'query', attendanceMeetingsQuery);
    sendPage(res, await deps.attendance.listMeetings(requireAuth(req), query));
  });

  router.get('/attendance/students/:userId', ...teacher, async (req, res) => {
    const { userId } = parseRequest(req, 'params', attendanceStudentParams);
    const query = parseRequest(req, 'query', attendanceHistoryQuery);
    const { history, meta } = await deps.attendance.forStudent(requireAuth(req), userId, query);
    sendData(res, history, { meta: { ...meta } });
  });

  router.get('/meetings/:meetingId/attendance', ...signedIn, async (req, res) => {
    const { meetingId } = parseRequest(req, 'params', attendanceMeetingParams);
    sendData(res, await deps.attendance.forMeeting(requireAuth(req), meetingId));
  });

  router.get('/meetings/:meetingId/attendance/:userId', ...signedIn, async (req, res) => {
    const { meetingId, userId } = parseRequest(req, 'params', attendancePersonParams);
    sendData(res, await deps.attendance.forPerson(requireAuth(req), meetingId, userId));
  });

  router.post('/admin/attendance', ...admin, async (req, res) => {
    const body = parseRequest(req, 'body', addAttendanceBody);
    sendData(res, await deps.attendance.add(requireAuth(req), body, actorOf(req, res)), {
      status: 201,
    });
  });

  router.post('/admin/attendance/:attendanceId/correction', ...admin, async (req, res) => {
    const { attendanceId } = parseRequest(req, 'params', attendanceIdParams);
    const body = parseRequest(req, 'body', correctAttendanceBody);
    sendData(
      res,
      await deps.attendance.correct(requireAuth(req), attendanceId, body, actorOf(req, res)),
    );
  });

  return router;
}

function actorOf(req: Request, res: Response): MeetingsActor {
  return { userId: requireAuth(req).userId, requestId: res.locals['requestId'] as string };
}
