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
  AdminDashboardSchema,
  AdminSessionActionSchema,
  AdminSessionSchema,
  AdminUserActionSchema,
  AdminUserDetailSchema,
  AdminUserSchema,
  AuditLogEntrySchema,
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

/** OpenAPI paths for /api/v1/admin (imported for its side effects by openapi/document.ts). */

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const tags = ['Admin'];
const base = '/api/v1/admin';

const PageMetaSchema = MetaSchema.extend({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
}).meta({ id: 'PageMeta' });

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
  403: errorResponse('Not an admin, or the account is not active', [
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
const notFound = errorResponse('No such account', ['NOT_FOUND']);

const userAction = {
  200: { description: 'The account after the action', ...json(envelope(AdminUserActionSchema)) },
  400: invalid,
  404: notFound,
};

// Dashboard -----------------------------------------------------------------------------------

registry.registerPath({
  method: 'get',
  path: `${base}/dashboard`,
  tags,
  summary: 'Counts for the admin home screen',
  security: bearerSecurity,
  responses: {
    200: { description: 'Dashboard counts', ...json(envelope(AdminDashboardSchema)) },
    ...common,
  },
});

// Registrations -------------------------------------------------------------------------------

registry.registerPath({
  method: 'get',
  path: `${base}/registrations`,
  tags,
  summary: 'Registrations waiting for review (oldest first), or past rejections',
  security: bearerSecurity,
  request: { query: registrationsQuery },
  responses: {
    200: { description: 'A page of applicants', ...json(pageOf(AdminUserSchema)) },
    400: invalid,
    ...common,
  },
});

registry.registerPath({
  method: 'post',
  path: `${base}/registrations/{userId}/approve`,
  tags,
  summary: 'Approve a registration',
  description:
    'PENDING_APPROVAL or REJECTED -> ACTIVE. Writes an audit row and an account.approved event. ' +
    'Approving an account that is already active changes nothing (changed: false). The ' +
    "applicant's waiting screen sees the change and asks them to sign in again.",
  security: bearerSecurity,
  request: { params: userIdParams },
  responses: {
    ...userAction,
    422: errorResponse('The account is suspended or deactivated', ['INVALID_STATE_TRANSITION']),
    ...common,
  },
});

registry.registerPath({
  method: 'post',
  path: `${base}/registrations/{userId}/reject`,
  tags,
  summary: 'Reject a registration',
  description:
    'PENDING_APPROVAL -> REJECTED, with a reason shown to the applicant. Ends their waiting ' +
    'session and writes an audit row and an account.rejected event. Repeating it changes nothing.',
  security: bearerSecurity,
  request: { params: userIdParams, body: json(rejectBody) },
  responses: {
    ...userAction,
    422: errorResponse('The account has already been approved', ['INVALID_STATE_TRANSITION']),
    ...common,
  },
});

// Users ---------------------------------------------------------------------------------------

registry.registerPath({
  method: 'get',
  path: `${base}/users`,
  tags,
  summary: 'Search and filter users',
  security: bearerSecurity,
  request: { query: usersQuery },
  responses: {
    200: { description: 'A page of users', ...json(pageOf(AdminUserSchema)) },
    400: invalid,
    ...common,
  },
});

registry.registerPath({
  method: 'post',
  path: `${base}/users`,
  tags,
  summary: 'Create a student, instructor or admin',
  security: bearerSecurity,
  request: { body: json(createUserBody) },
  responses: {
    201: { description: 'The new account', ...json(envelope(AdminUserDetailSchema)) },
    400: errorResponse('Invalid body or phone number', ['VALIDATION_ERROR', 'PHONE_INVALID']),
    409: errorResponse('The phone number is already registered (details.userId)', [
      'ALREADY_EXISTS',
    ]),
    ...common,
  },
});

registry.registerPath({
  method: 'get',
  path: `${base}/users/{userId}`,
  tags,
  summary: 'One user, with roles and the active session',
  security: bearerSecurity,
  request: { params: userIdParams },
  responses: {
    200: { description: 'User details', ...json(envelope(AdminUserDetailSchema)) },
    400: invalid,
    404: notFound,
    ...common,
  },
});

registry.registerPath({
  method: 'patch',
  path: `${base}/users/{userId}`,
  tags,
  summary: "Change a user's name or phone number",
  security: bearerSecurity,
  request: { params: userIdParams, body: json(updateUserBody) },
  responses: {
    200: { description: 'User details', ...json(envelope(AdminUserDetailSchema)) },
    400: errorResponse('Invalid body or phone number', ['VALIDATION_ERROR', 'PHONE_INVALID']),
    404: notFound,
    409: errorResponse('The phone number is already registered', ['ALREADY_EXISTS']),
    ...common,
  },
});

const statusPaths = [
  {
    action: 'suspend',
    summary: 'Suspend an account',
    description:
      'ACTIVE -> SUSPENDED. Ends the active session at once (the next request fails) and writes ' +
      'an audit row and an account.suspended event.',
    body: true,
  },
  {
    action: 'reactivate',
    summary: 'Reactivate a suspended or deactivated account',
    description: 'SUSPENDED or DEACTIVATED -> ACTIVE. The person signs in again.',
    body: false,
  },
  {
    action: 'deactivate',
    summary: 'Deactivate an account',
    description: 'ACTIVE or SUSPENDED -> DEACTIVATED. Ends the active session at once.',
    body: true,
  },
] as const;

for (const path of statusPaths) {
  registry.registerPath({
    method: 'post',
    path: `${base}/users/{userId}/${path.action}`,
    tags,
    summary: path.summary,
    description: `${path.description} Repeating it changes nothing (changed: false).`,
    security: bearerSecurity,
    request: path.body
      ? { params: userIdParams, body: { ...json(statusChangeBody), required: false } }
      : { params: userIdParams },
    responses: {
      ...userAction,
      422: errorResponse('Not allowed from the current status, or not allowed for this account', [
        'INVALID_STATE_TRANSITION',
        'SELF_ACTION_NOT_ALLOWED',
        'LAST_ADMIN',
      ]),
      ...common,
    },
  });
}

registry.registerPath({
  method: 'put',
  path: `${base}/users/{userId}/roles/{role}`,
  tags,
  summary: 'Give a user a role',
  description: 'Takes effect on their next request. Repeating it changes nothing.',
  security: bearerSecurity,
  request: { params: userRoleParams },
  responses: { ...userAction, ...common },
});

registry.registerPath({
  method: 'delete',
  path: `${base}/users/{userId}/roles/{role}`,
  tags,
  summary: 'Take a role away from a user',
  description:
    'Everyone keeps at least one role, at least one active admin remains, and admins cannot ' +
    'remove their own admin role.',
  security: bearerSecurity,
  request: { params: userRoleParams },
  responses: {
    ...userAction,
    422: errorResponse('The role cannot be removed', [
      'UNPROCESSABLE',
      'SELF_ACTION_NOT_ALLOWED',
      'LAST_ADMIN',
    ]),
    ...common,
  },
});

// Sessions ------------------------------------------------------------------------------------

registry.registerPath({
  method: 'get',
  path: `${base}/users/{userId}/sessions`,
  tags,
  summary: "A user's sessions, newest first (ended ones included)",
  security: bearerSecurity,
  request: { params: userIdParams, query: userSessionsQuery },
  responses: {
    200: { description: 'A page of sessions', ...json(pageOf(AdminSessionSchema)) },
    400: invalid,
    404: notFound,
    ...common,
  },
});

registry.registerPath({
  method: 'get',
  path: `${base}/sessions`,
  tags,
  summary: 'Sessions across the platform, newest first',
  security: bearerSecurity,
  request: { query: sessionsQuery },
  responses: {
    200: { description: 'A page of sessions', ...json(pageOf(AdminSessionSchema)) },
    400: invalid,
    ...common,
  },
});

registry.registerPath({
  method: 'post',
  path: `${base}/sessions/{sessionId}/revoke`,
  tags,
  summary: 'Sign a device out (plan.md D4)',
  description:
    'Ends the session at once; the person can then sign in on another device. Revoking an ' +
    'ended session changes nothing.',
  security: bearerSecurity,
  request: { params: sessionIdParams },
  responses: {
    200: { description: 'The session', ...json(envelope(AdminSessionActionSchema)) },
    400: invalid,
    404: errorResponse('No such session', ['NOT_FOUND']),
    422: errorResponse('That is the session making this request', ['SELF_ACTION_NOT_ALLOWED']),
    ...common,
  },
});

// Activity log --------------------------------------------------------------------------------

registry.registerPath({
  method: 'get',
  path: `${base}/audit-logs`,
  tags,
  summary: 'Activity log, newest first',
  security: bearerSecurity,
  request: { query: auditLogsQuery },
  responses: {
    200: { description: 'A page of audit entries', ...json(pageOf(AuditLogEntrySchema)) },
    400: invalid,
    ...common,
  },
});

// UK GDPR (plan.md Phase 8) -------------------------------------------------------------------

registry.registerPath({
  method: 'get',
  path: `${base}/users/{userId}/export`,
  tags,
  summary: 'Export everything held about a person',
  description:
    'A subject access request: account, roles, enrolments, assignments, classes hosted, ' +
    'attendance with join and leave times, class blocks and bans, devices, sessions, notifications, activity and security events, as JSON. Tokens, code ' +
    'hashes and hashed IP addresses are not included. Writes a user.data_exported audit row.',
  security: bearerSecurity,
  request: { params: userIdParams },
  responses: {
    200: {
      description: 'The export (shape documented in the example; may grow)',
      ...json(envelope(z.record(z.string(), z.unknown()).meta({ id: 'UserDataExport' }))),
    },
    404: notFound,
    ...common,
  },
});

registry.registerPath({
  method: 'post',
  path: `${base}/users/{userId}/erase`,
  tags,
  summary: 'Erase a deactivated or rejected account’s personal data',
  description:
    'Removes the name, number, status reason, devices, sessions, push tokens, notifications ' +
    'and photo. The account stays as an anonymous record (erasedAt set) and can never be ' +
    'changed again. The person can register again as a new account. Repeating it changes ' +
    'nothing (changed: false).',
  security: bearerSecurity,
  request: { params: userIdParams },
  responses: {
    ...userAction,
    422: errorResponse('Not deactivated or rejected, or your own account', ['ERASE_NOT_ALLOWED']),
    ...common,
  },
});
