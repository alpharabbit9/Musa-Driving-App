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
  cancelMeetingBody,
  CreatedMeetingSchema,
  createMeetingBody,
  IssuedJoinCodeSchema,
  joinByCodeBody,
  JoinEligibilitySchema,
  joinMeetingBody,
  MeetingDetailSchema,
  meetingIdParams,
  meetingsQuery,
  MeetingSummarySchema,
  RevokedJoinCodeSchema,
  SharedJoinCodeSchema,
  updateMeetingBody,
} from './meetings.schemas.js';

/**
 * OpenAPI paths for meetings, join codes, join eligibility and room tokens (plan.md Phases 6, 10).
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
const notFound = errorResponse('No such class, or the caller can’t see it', ['NOT_FOUND']);
const wrongState = errorResponse('The class is not in a state that allows this', [
  'INVALID_STATE_TRANSITION',
  'UNPROCESSABLE',
]);

function path(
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
    path: `${v1}${url}`,
    tags: ['Meetings'],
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

path('get', '/meetings', 'List classes the caller can see', {
  description:
    'Admins see every class. Instructors see the classes of the groups they teach; students ' +
    'the classes of the groups they are in (active groups only).',
  request: { query: meetingsQuery },
  ok: { description: 'A page of classes', schema: pageOf(MeetingSummarySchema) },
  errors: { 400: invalid },
});

path('post', '/meetings', 'Create a class (instructor for their groups, or admin)', {
  description:
    'SCHEDULED needs startsAtLocal (London time). INSTANT starts now and is created LIVE. A join ' +
    'code and link are made with the class and returned in joinCode.',
  request: { body: json(createMeetingBody) },
  ok: {
    status: 201,
    description: 'The class and its join code',
    schema: envelope(CreatedMeetingSchema),
  },
  errors: { 400: invalid, 404: notFound, 422: wrongState },
});

path('get', '/meetings/{meetingId}', 'A class, and what the caller may do', {
  request: { params: meetingIdParams },
  ok: { description: 'The class', schema: envelope(MeetingDetailSchema) },
  errors: { 404: notFound },
});

path('patch', '/meetings/{meetingId}', 'Change a class (its hosts)', {
  description:
    'Before it starts: anything. While live: everything except the start time. Finished or ' +
    'cancelled classes can’t change.',
  request: { params: meetingIdParams, body: json(updateMeetingBody) },
  ok: { description: 'The class', schema: envelope(MeetingDetailSchema) },
  errors: { 400: invalid, 404: notFound, 422: wrongState },
});

path('post', '/meetings/{meetingId}/start', 'Start a scheduled class (SCHEDULED → LIVE)', {
  description: 'From 1 hour before its start time until its end time.',
  request: { params: meetingIdParams },
  ok: { description: 'The class', schema: envelope(MeetingDetailSchema) },
  errors: { 404: notFound, 422: wrongState },
});

path('post', '/meetings/{meetingId}/end', 'End a live class (LIVE → ENDED)', {
  request: { params: meetingIdParams },
  ok: { description: 'The class', schema: envelope(MeetingDetailSchema) },
  errors: { 404: notFound, 422: wrongState },
});

path('post', '/meetings/{meetingId}/cancel', 'Cancel a scheduled class (SCHEDULED → CANCELLED)', {
  request: { params: meetingIdParams, body: json(cancelMeetingBody) },
  ok: { description: 'The class', schema: envelope(MeetingDetailSchema) },
  errors: { 400: invalid, 404: notFound, 422: wrongState },
});

path('get', '/meetings/{meetingId}/join-code', 'The join code and link to share (its hosts)', {
  description: 'Scheduled and live classes only. Never cached.',
  request: { params: meetingIdParams },
  ok: { description: 'The code and link', schema: envelope(SharedJoinCodeSchema) },
  errors: { 404: notFound, 422: wrongState },
});

path('post', '/meetings/{meetingId}/join-codes', 'Make a new join code (its hosts)', {
  description:
    'Replaces the current code at once (ADR-007): the old code and its link stop working.',
  request: { params: meetingIdParams },
  ok: { status: 201, description: 'The new code', schema: envelope(IssuedJoinCodeSchema) },
  errors: {
    404: notFound,
    409: errorResponse('Changed at the same time', ['CONFLICT']),
    422: wrongState,
  },
});

path('post', '/meetings/{meetingId}/join-codes/revoke', 'Revoke the join code (admin)', {
  description: 'No student can join until a host makes a new code. Repeating it changes nothing.',
  request: { params: meetingIdParams },
  ok: { description: 'The code status', schema: envelope(RevokedJoinCodeSchema) },
  errors: { 404: notFound },
});

path('post', '/meetings/join-by-code', 'Join with only a code or link', {
  description:
    'Finds the class the code belongs to, then answers exactly like POST …/{meetingId}/join. A ' +
    'code that matches no class is one generic 404, and repeated wrong codes are limited.',
  request: { body: json(joinByCodeBody) },
  ok: { description: 'The answer', schema: envelope(JoinEligibilitySchema) },
  errors: {
    400: invalid,
    404: errorResponse('No class uses this code now', ['JOIN_CODE_UNKNOWN']),
  },
});

path('post', '/meetings/{meetingId}/join', 'Join a class: check access and get the room token', {
  description:
    'Runs every access rule (AUTHORIZATION §7): the class state, the join code, enrolment or ' +
    'access, bans, the join window and capacity. A "no" is 200 with eligible false and a reason. ' +
    'An eligible answer for a live class, with video on, carries `connection`: the LiveKit URL ' +
    'and a 10-minute room token whose room, identity and permissions the server chose. Call it ' +
    'again to reconnect after a drop.',
  request: { params: meetingIdParams, body: json(joinMeetingBody) },
  ok: { description: 'The answer', schema: envelope(JoinEligibilitySchema) },
  errors: { 400: invalid, 404: notFound },
});
