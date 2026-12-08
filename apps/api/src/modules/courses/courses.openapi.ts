import { z } from 'zod';
import {
  bearerSecurity,
  envelope,
  errorResponse,
  errorResponses,
  MetaSchema,
  registry,
} from '../../openapi/registry.js';
import {
  AssignmentActionSchema,
  assignBody,
  assignmentParams,
  CourseActionSchema,
  CourseDetailSchema,
  courseIdParams,
  CourseSchema,
  coursesQuery,
  createCourseBody,
  createGroupBody,
  enrolBody,
  EnrollmentActionSchema,
  enrollmentParams,
  EnrollmentSchema,
  enrollmentsQuery,
  GroupActionSchema,
  GroupDetailSchema,
  groupIdParams,
  groupsQuery,
  GroupSummarySchema,
  removeEnrollmentBody,
  updateCourseBody,
  updateGroupBody,
} from './courses.schemas.js';

/**
 * OpenAPI paths for courses, groups, enrolments and instructor assignments (plan.md Phase 5).
 * Imported for its side effects by openapi/document.ts.
 */

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const v1 = '/api/v1';

const PageMetaSchema = MetaSchema.extend({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});
const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), meta: PageMetaSchema });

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
const notFound = (what: string) =>
  errorResponse(`No such ${what}, or the caller can't see it`, ['NOT_FOUND']);
const archived = errorResponse('The course or group is archived', ['INVALID_STATE_TRANSITION']);

function path(
  method: 'get' | 'post' | 'patch',
  url: string,
  tag: string,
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
    path: `${v1}${url}`,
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

// Courses -------------------------------------------------------------------------------------

path('get', '/courses', 'Courses', 'List courses the caller can see', {
  description:
    'Admins see every course (filter by status). Instructors and students see active courses ' +
    'that hold one of their groups.',
  request: { query: coursesQuery },
  ok: { description: 'A page of courses, A to Z', schema: pageOf(CourseSchema) },
  errors: { 400: invalid },
});

path('post', '/courses', 'Courses', 'Create a course (admin)', {
  request: { body: json(createCourseBody) },
  ok: { status: 201, description: 'The new course', schema: envelope(CourseSchema) },
  errors: { 400: invalid },
});

path('get', '/courses/{courseId}', 'Courses', 'A course and the groups the caller can see', {
  request: { params: courseIdParams },
  ok: { description: 'The course', schema: envelope(CourseDetailSchema) },
  errors: { 404: notFound('course') },
});

path('patch', '/courses/{courseId}', 'Courses', 'Rename or describe a course (admin)', {
  request: { params: courseIdParams, body: json(updateCourseBody) },
  ok: { description: 'The course', schema: envelope(CourseSchema) },
  errors: { 400: invalid, 404: notFound('course') },
});

path('post', '/courses/{courseId}/archive', 'Courses', 'Archive a course and its groups (admin)', {
  description:
    'Archives the course and every active group in it. Nothing is deleted: enrolments and ' +
    'assignments are kept. Repeating it changes nothing (changed: false).',
  request: { params: courseIdParams },
  ok: { description: 'The course', schema: envelope(CourseActionSchema) },
  errors: { 404: notFound('course') },
});

path('post', '/courses/{courseId}/restore', 'Courses', 'Restore an archived course (admin)', {
  description: 'Restores the course only. Restore its groups one by one as needed.',
  request: { params: courseIdParams },
  ok: { description: 'The course', schema: envelope(CourseActionSchema) },
  errors: { 404: notFound('course') },
});

// Groups --------------------------------------------------------------------------------------

path('get', '/groups', 'Groups', 'List groups the caller can see', {
  description:
    'Admins see every group, and can filter by a student’s or instructor’s groups. ' +
    'Instructors see their assigned groups; students their enrolled groups (active only).',
  request: { query: groupsQuery },
  ok: { description: 'A page of groups', schema: pageOf(GroupSummarySchema) },
  errors: { 400: invalid },
});

path('post', '/groups', 'Groups', 'Create a group in a course (admin)', {
  request: { body: json(createGroupBody) },
  ok: { status: 201, description: 'The new group', schema: envelope(GroupDetailSchema) },
  errors: { 400: invalid, 404: notFound('course'), 422: archived },
});

path('get', '/groups/{groupId}', 'Groups', 'A group, its instructors and what the caller may do', {
  request: { params: groupIdParams },
  ok: { description: 'The group', schema: envelope(GroupDetailSchema) },
  errors: { 404: notFound('group') },
});

path('patch', '/groups/{groupId}', 'Groups', 'Rename or describe a group (admin)', {
  request: { params: groupIdParams, body: json(updateGroupBody) },
  ok: { description: 'The group', schema: envelope(GroupDetailSchema) },
  errors: { 400: invalid, 404: notFound('group') },
});

path('post', '/groups/{groupId}/archive', 'Groups', 'Archive a group (admin)', {
  description:
    'Students and instructors stop seeing the group at once. Enrolments and assignments are ' +
    'kept, so restoring it brings everyone back.',
  request: { params: groupIdParams },
  ok: { description: 'The group', schema: envelope(GroupActionSchema) },
  errors: { 404: notFound('group') },
});

path('post', '/groups/{groupId}/restore', 'Groups', 'Restore an archived group (admin)', {
  request: { params: groupIdParams },
  ok: { description: 'The group', schema: envelope(GroupActionSchema) },
  errors: { 404: notFound('group'), 422: archived },
});

// Enrolments ----------------------------------------------------------------------------------

path('get', '/groups/{groupId}/enrollments', 'Groups', 'The students in a group', {
  description:
    'Admins and the group’s instructors. Active first, then removed (with status=ALL). ' +
    'Phone numbers are included for admins only.',
  request: { params: groupIdParams, query: enrollmentsQuery },
  ok: { description: 'A page of enrolments', schema: pageOf(EnrollmentSchema) },
  errors: { 400: invalid, 404: notFound('group') },
});

path('post', '/groups/{groupId}/enrollments', 'Groups', 'Enrol a student (admin)', {
  description:
    'The person needs the student role and an ACTIVE or PENDING_APPROVAL account. Enrolling ' +
    'someone already in the group changes nothing (200, changed: false).',
  request: { params: groupIdParams, body: json(enrolBody) },
  ok: { status: 201, description: 'The enrolment', schema: envelope(EnrollmentActionSchema) },
  errors: {
    400: invalid,
    404: notFound('group or student'),
    422: errorResponse('The group is archived, or the person can’t be enrolled', [
      'INVALID_STATE_TRANSITION',
      'UNPROCESSABLE',
    ]),
  },
});

path(
  'post',
  '/groups/{groupId}/enrollments/{studentId}/remove',
  'Groups',
  'Remove a student from a group (admin)',
  {
    description:
      'Ends the enrolment (history is kept); the student loses access on their next request.',
    request: { params: enrollmentParams, body: json(removeEnrollmentBody) },
    ok: { description: 'The enrolment', schema: envelope(EnrollmentActionSchema) },
    errors: { 400: invalid, 404: notFound('enrolment') },
  },
);

// Instructor assignments ----------------------------------------------------------------------

path('post', '/groups/{groupId}/instructors', 'Groups', 'Assign an instructor (admin)', {
  description:
    'The person needs the instructor role and an ACTIVE account. Repeating it changes nothing.',
  request: { params: groupIdParams, body: json(assignBody) },
  ok: { status: 201, description: 'The assignment', schema: envelope(AssignmentActionSchema) },
  errors: {
    400: invalid,
    404: notFound('group or instructor'),
    422: errorResponse('The group is archived, or the person can’t be assigned', [
      'INVALID_STATE_TRANSITION',
      'UNPROCESSABLE',
    ]),
  },
});

path(
  'post',
  '/groups/{groupId}/instructors/{instructorId}/remove',
  'Groups',
  'Unassign an instructor (admin)',
  {
    request: { params: assignmentParams },
    ok: { description: 'The assignment', schema: envelope(AssignmentActionSchema) },
    errors: { 404: notFound('assignment') },
  },
);

// Own scope -----------------------------------------------------------------------------------

path('get', '/users/me/groups', 'Users', 'The student’s groups', {
  description: 'Active groups in active courses the student is enrolled in.',
  ok: { description: 'The groups', schema: envelope(z.array(GroupSummarySchema)) },
});

path('get', '/instructor/groups', 'Groups', 'The groups the instructor teaches', {
  ok: { description: 'The groups', schema: envelope(z.array(GroupSummarySchema)) },
});
