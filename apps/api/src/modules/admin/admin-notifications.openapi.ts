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
  AnnouncementSchema,
  announcementIdParams,
  announcementsQuery,
  createAnnouncementBody,
  NotificationsSummarySchema,
  PlatformSettingsSchema,
  updateSettingsBody,
} from './admin-notifications.schemas.js';

/**
 * OpenAPI paths for announcements, push delivery status (A7) and platform settings (A5),
 * plan.md Phase 7. Imported by openapi/document.ts.
 */

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const base = '/api/v1/admin';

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

function path(
  method: 'get' | 'post' | 'patch',
  url: string,
  tag: 'Announcements' | 'Platform settings',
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
    path: `${base}${url}`,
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

path('get', '/notifications/summary', 'Announcements', 'Push health over the last 7 days', {
  ok: { description: 'The summary', schema: envelope(NotificationsSummarySchema) },
});

path('get', '/announcements', 'Announcements', 'Announcements, newest first, with delivery', {
  request: { query: announcementsQuery },
  ok: {
    description: 'A page of announcements',
    schema: z.object({
      data: z.array(AnnouncementSchema),
      meta: MetaSchema.extend({
        page: z.number().int(),
        pageSize: z.number().int(),
        total: z.number().int(),
        totalPages: z.number().int(),
      }),
    }),
  },
  errors: { 400: invalid },
});

path('post', '/announcements', 'Announcements', 'Send an announcement', {
  description:
    'Goes to active accounts only: everyone, all students, all instructors, or one group (its ' +
    'students and instructors). The worker delivers it in the background; stats fill in as it ' +
    'goes. It can’t be edited or recalled.',
  request: { body: json(createAnnouncementBody) },
  ok: { status: 201, description: 'The announcement', schema: envelope(AnnouncementSchema) },
  errors: {
    400: invalid,
    404: errorResponse('No such group', ['NOT_FOUND']),
    422: errorResponse('The group is archived', ['UNPROCESSABLE']),
  },
});

path('get', '/announcements/{announcementId}', 'Announcements', 'One announcement', {
  request: { params: announcementIdParams },
  ok: { description: 'The announcement', schema: envelope(AnnouncementSchema) },
  errors: { 404: errorResponse('No such announcement', ['NOT_FOUND']) },
});

path('get', '/settings', 'Platform settings', 'Platform settings, defaults and limits', {
  ok: { description: 'The settings', schema: envelope(PlatformSettingsSchema) },
});

path('patch', '/settings', 'Platform settings', 'Change platform settings', {
  description:
    'Send only what changes. Each change is audited. Changing the reminder times moves the ' +
    'reminders of upcoming classes. videoEnabled can’t be turned on while LiveKit isn’t configured (videoAvailable).',
  request: { body: json(updateSettingsBody) },
  ok: { description: 'The settings', schema: envelope(PlatformSettingsSchema) },
  errors: {
    400: invalid,
    422: errorResponse('Not possible yet (video)', ['UNPROCESSABLE']),
  },
});
