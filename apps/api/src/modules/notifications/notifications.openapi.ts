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
  NotificationPreferencesSchema,
  NotificationSchema,
  notificationIdParams,
  notificationsQuery,
  pushTokenBody,
  PushTokenResultSchema,
  ReadAllResultSchema,
  UnreadCountSchema,
  unregisterPushTokenBody,
  updatePreferencesBody,
} from './notifications.schemas.js';

/** OpenAPI paths for notifications (plan.md Phase 7). Imported by openapi/document.ts. */

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const v1 = '/api/v1';

const common = {
  401: errorResponse('Not signed in, or the session has ended', [
    'UNAUTHENTICATED',
    'TOKEN_INVALID',
    'TOKEN_EXPIRED',
    'SESSION_REVOKED',
    'SESSION_EXPIRED',
  ]),
  403: errorResponse('The account is not active', [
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
  summary: string,
  options: {
    description?: string;
    request?: Record<string, unknown>;
    ok: { description: string; schema?: z.ZodType; status?: number };
    errors?: Record<number, unknown>;
  },
) {
  registry.registerPath({
    method,
    path: `${v1}${url}`,
    tags: ['Notifications'],
    summary,
    ...(options.description ? { description: options.description } : {}),
    security: bearerSecurity,
    ...(options.request ? { request: options.request } : {}),
    responses: {
      [options.ok.status ?? 200]: {
        description: options.ok.description,
        ...(options.ok.schema ? json(options.ok.schema) : {}),
      },
      ...options.errors,
      ...common,
    },
  });
}

path('get', '/notifications', 'The caller’s notifications, newest first', {
  description: 'meta.unread is the number not yet read (for the badge).',
  request: { query: notificationsQuery },
  ok: {
    description: 'A page of notifications',
    schema: z.object({
      data: z.array(NotificationSchema),
      meta: MetaSchema.extend({
        page: z.number().int(),
        pageSize: z.number().int(),
        total: z.number().int(),
        totalPages: z.number().int(),
        unread: z.number().int(),
      }),
    }),
  },
  errors: { 400: invalid },
});

path('get', '/notifications/unread-count', 'How many notifications are unread', {
  ok: { description: 'The count', schema: envelope(UnreadCountSchema) },
});

path('post', '/notifications/{notificationId}/read', 'Mark one notification read', {
  description: 'Repeating it keeps the first read time.',
  request: { params: notificationIdParams },
  ok: { description: 'The notification', schema: envelope(NotificationSchema) },
  errors: { 404: errorResponse('Not one of the caller’s notifications', ['NOT_FOUND']) },
});

path('post', '/notifications/read-all', 'Mark every notification read', {
  ok: { description: 'How many changed', schema: envelope(ReadAllResultSchema) },
});

path('get', '/notifications/preferences', 'The caller’s push preferences', {
  ok: { description: 'The preferences', schema: envelope(NotificationPreferencesSchema) },
});

path('patch', '/notifications/preferences', 'Change push preferences', {
  request: { body: json(updatePreferencesBody) },
  ok: { description: 'The preferences', schema: envelope(NotificationPreferencesSchema) },
  errors: { 400: invalid },
});

path('post', '/notifications/push-tokens', 'Register this install’s push token', {
  description:
    'Also allowed while waiting for approval, so the approval push arrives. Re-registering ' +
    'the same token moves it to the caller; older tokens of the same device stop being used.',
  request: { body: json(pushTokenBody) },
  ok: { description: 'Registered', schema: envelope(PushTokenResultSchema) },
  errors: { 400: invalid },
});

path('post', '/notifications/push-tokens/unregister', 'Stop pushes to a token', {
  description: 'Only the caller’s own token changes. Repeating it changes nothing.',
  request: { body: json(unregisterPushTokenBody) },
  ok: { status: 204, description: 'Done' },
  errors: { 400: invalid },
});
