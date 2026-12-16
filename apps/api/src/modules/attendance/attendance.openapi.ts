import { z } from 'zod';
import {
  bearerSecurity,
  envelope,
  errorResponse,
  errorResponses,
  MetaSchema,
  registry,
} from '../../openapi/registry.js';
import { MeetingDetailSchema, meetingIdParams } from '../meetings/meetings.schemas.js';
import {
  MeetingControlsSchema,
  ModerationResultSchema,
  MuteAllResultSchema,
  muteBody,
  ParticipantControlsSchema,
  participantParams,
  participantPermissionsBody,
  removeParticipantBody,
} from '../meetings/moderation.schemas.js';
import {
  addAttendanceBody,
  AttendanceHistorySchema,
  attendanceHistoryQuery,
  attendanceIdParams,
  attendanceMeetingParams,
  AttendanceMeetingSchema,
  attendanceMeetingsQuery,
  attendancePersonParams,
  attendanceStudentParams,
  correctAttendanceBody,
  MeetingAttendanceSchema,
  PersonAttendanceSchema,
} from './attendance.schemas.js';

/**
 * OpenAPI paths for Phase 11: attendance, and the host controls of a live class. Imported for
 * its side effects by openapi/document.ts.
 */

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });

const PageMetaSchema = MetaSchema.extend({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

const common = {
  401: errorResponse('Not signed in, or the session has ended', [
    'UNAUTHENTICATED',
    'TOKEN_INVALID',
    'TOKEN_EXPIRED',
    'SESSION_REVOKED',
    'SESSION_EXPIRED',
  ]),
  403: errorResponse('Not allowed, or the account is not active', [
    'FORBIDDEN',
    'ACCOUNT_PENDING_APPROVAL',
    'ACCOUNT_REJECTED',
    'ACCOUNT_SUSPENDED',
    'ACCOUNT_DEACTIVATED',
  ]),
  429: errorResponse('Too many requests', ['RATE_LIMITED']),
  ...errorResponses,
};
const invalid = errorResponse('Invalid parameter or body', ['VALIDATION_ERROR']);
const notFound = errorResponse('No such record, or the caller can’t see it', ['NOT_FOUND']);

function path(
  tag: string,
  method: 'get' | 'post' | 'patch',
  url: string,
  summary: string,
  options: {
    description?: string;
    request?: Record<string, unknown>;
    ok: { description: string; schema: z.ZodType; status?: number };
    errors?: Record<number, unknown>;
  },
) {
  registry.registerPath({
    method,
    path: `/api/v1${url}`,
    tags: [tag],
    summary,
    ...(options.description ? { description: options.description } : {}),
    security: bearerSecurity,
    ...(options.request ? { request: options.request } : {}),
    responses: {
      [options.ok.status ?? 200]: {
        description: options.ok.description,
        ...json(options.ok.schema),
      },
      ...options.errors,
      ...common,
    },
  });
}

// Host controls -------------------------------------------------------------------------------

const controls = 'Host controls';
const notLive = errorResponse(
  'The class isn’t live, the person isn’t in it now, or they are a host',
  ['INVALID_STATE_TRANSITION', 'UNPROCESSABLE'],
);
const noVideo = errorResponse('The video service didn’t answer; trying again is safe', [
  'SERVICE_UNAVAILABLE',
]);

path(
  controls,
  'get',
  '/meetings/{meetingId}/controls',
  'The lock, and students with something blocked',
  {
    request: { params: meetingIdParams },
    ok: { description: 'The controls in force', schema: envelope(MeetingControlsSchema) },
    errors: { 404: notFound },
  },
);

path(controls, 'post', '/meetings/{meetingId}/lock', 'Stop anyone else joining a live class', {
  description: 'People already in the class stay. Hosts can always join. Repeating it is fine.',
  request: { params: meetingIdParams },
  ok: { description: 'The class', schema: envelope(MeetingDetailSchema) },
  errors: { 404: notFound, 422: notLive },
});

path(controls, 'post', '/meetings/{meetingId}/unlock', 'Let people join again', {
  request: { params: meetingIdParams },
  ok: { description: 'The class', schema: envelope(MeetingDetailSchema) },
  errors: { 404: notFound, 422: notLive },
});

path(controls, 'post', '/meetings/{meetingId}/mute-all', 'Turn off every student’s microphone', {
  description: 'Students can turn their own back on. Hosts are left alone.',
  request: { params: meetingIdParams },
  ok: { description: 'How many were on', schema: envelope(MuteAllResultSchema) },
  errors: { 404: notFound, 422: notLive, 503: noVideo },
});

path(
  controls,
  'post',
  '/meetings/{meetingId}/participants/{userId}/mute',
  'Turn off a student’s microphone, camera or screen share',
  {
    description: 'They can turn it back on. To stop that, change their permissions.',
    request: { params: participantParams, body: json(muteBody) },
    ok: { description: 'The student', schema: envelope(ModerationResultSchema) },
    errors: { 400: invalid, 404: notFound, 422: notLive, 503: noVideo },
  },
);

path(
  controls,
  'patch',
  '/meetings/{meetingId}/participants/{userId}/permissions',
  'Block or allow a student’s microphone, camera or screen share',
  {
    description:
      'Applies at once and for the rest of the class, including if they leave and come back. ' +
      'What the class allows all students is changed with PATCH /meetings/{meetingId}.',
    request: { params: participantParams, body: json(participantPermissionsBody) },
    ok: { description: 'The student', schema: envelope(ModerationResultSchema) },
    errors: { 400: invalid, 404: notFound, 422: notLive, 503: noVideo },
  },
);

path(
  controls,
  'post',
  '/meetings/{meetingId}/participants/{userId}/remove',
  'Remove a student from a live class',
  {
    description:
      'Without `ban` they can join again. With it, every later join to this class is refused ' +
      '(BANNED) until a host allows them back.',
    request: { params: participantParams, body: json(removeParticipantBody) },
    ok: { description: 'The student', schema: envelope(ModerationResultSchema) },
    errors: { 400: invalid, 404: notFound, 422: notLive, 503: noVideo },
  },
);

path(
  controls,
  'post',
  '/meetings/{meetingId}/participants/{userId}/unban',
  'Let a removed student join again',
  {
    request: { params: participantParams },
    ok: { description: 'The student', schema: envelope(ParticipantControlsSchema) },
    errors: { 404: notFound, 422: notLive },
  },
);

// Attendance ----------------------------------------------------------------------------------

const attendance = 'Attendance';
const notEnded = errorResponse('The class hasn’t ended, or the person isn’t on its attendance', [
  'INVALID_STATE_TRANSITION',
  'UNPROCESSABLE',
]);
const overlap = errorResponse('They already have a recorded time then', ['CONFLICT']);
const HistoryEnvelope = z.object({ data: AttendanceHistorySchema, meta: PageMetaSchema });

path(attendance, 'get', '/users/me/attendance', 'My attendance, newest class first', {
  description: 'Finished classes only. `data.totals` covers every class, not only this page.',
  request: { query: attendanceHistoryQuery },
  ok: { description: 'My results', schema: HistoryEnvelope },
  errors: { 400: invalid },
});

path(attendance, 'get', '/attendance/meetings', 'Live and finished classes with their totals', {
  description: 'Admins see every class; instructors the classes of the groups they teach.',
  request: { query: attendanceMeetingsQuery },
  ok: {
    description: 'A page of classes, newest first',
    schema: z.object({ data: z.array(AttendanceMeetingSchema), meta: PageMetaSchema }),
  },
  errors: { 400: invalid },
});

path(attendance, 'get', '/attendance/students/{userId}', 'A student’s attendance', {
  description: 'Instructors get only the classes of the groups they teach.',
  request: { params: attendanceStudentParams, query: attendanceHistoryQuery },
  ok: { description: 'Their results', schema: HistoryEnvelope },
  errors: { 400: invalid, 404: notFound },
});

path(attendance, 'get', '/meetings/{meetingId}/attendance', 'Attendance for a class (its hosts)', {
  description:
    'Every student who was in the group while the class ran, including those who never joined. ' +
    'While the class is live, the figures so far.',
  request: { params: attendanceMeetingParams },
  ok: { description: 'The attendance', schema: envelope(MeetingAttendanceSchema) },
  errors: { 404: notFound },
});

path(
  attendance,
  'get',
  '/meetings/{meetingId}/attendance/{userId}',
  'One student in a class, with each time they joined and left',
  {
    request: { params: attendancePersonParams },
    ok: { description: 'Their attendance', schema: envelope(PersonAttendanceSchema) },
    errors: { 404: notFound },
  },
);

path(attendance, 'post', '/admin/attendance', 'Add a time that wasn’t recorded (admin)', {
  description:
    'After the class has ended. Cut to when the class was live; works the result out again and ' +
    'is kept in the activity log with the reason.',
  request: { body: json(addAttendanceBody) },
  ok: { status: 201, description: 'The student', schema: envelope(PersonAttendanceSchema) },
  errors: { 400: invalid, 404: notFound, 409: overlap, 422: notEnded },
});

path(
  attendance,
  'post',
  '/admin/attendance/{attendanceId}/correction',
  'Correct a recorded time (admin)',
  {
    description:
      'After the class has ended. The same joinedAt and leftAt means the time isn’t counted. ' +
      'Works the result out again; the before and after go in the activity log with the reason.',
    request: { params: attendanceIdParams, body: json(correctAttendanceBody) },
    ok: { description: 'The student', schema: envelope(PersonAttendanceSchema) },
    errors: { 400: invalid, 404: notFound, 409: overlap, 422: notEnded },
  },
);
