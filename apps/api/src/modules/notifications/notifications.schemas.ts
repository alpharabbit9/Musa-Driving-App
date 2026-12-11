import { z } from 'zod';
import { pageQuerySchema } from '../../shared/http/pagination.js';
import { isoDateTime } from '../auth/auth.schemas.js';
import { NotificationType } from './notification-content.js';

/**
 * Request and response shapes for the in-app notification list, push tokens and push
 * preferences (plan.md Phase 7, S6/I11). Also used for the OpenAPI contract.
 */

export const notificationIdParams = z.object({ notificationId: z.uuid() });

export const notificationsQuery = pageQuerySchema.extend({
  unread: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
    .meta({ description: 'true: only notifications not yet read.' }),
});
export type NotificationsQuery = z.infer<typeof notificationsQuery>;

export const NotificationTypeSchema = z
  .enum(Object.values(NotificationType) as [NotificationType, ...NotificationType[]])
  .meta({ id: 'NotificationType' });

export const NotificationSchema = z
  .object({
    id: z.uuid(),
    type: NotificationTypeSchema,
    title: z.string(),
    body: z.string(),
    meetingId: z.uuid().nullable().meta({ description: 'Opens this class when set.' }),
    announcementId: z.uuid().nullable(),
    readAt: isoDateTime.nullable(),
    createdAt: isoDateTime,
  })
  .meta({ id: 'Notification' });

export const UnreadCountSchema = z.object({ unread: z.number().int() }).meta({ id: 'UnreadCount' });

export const ReadAllResultSchema = z
  .object({ updated: z.number().int().meta({ description: 'How many were marked read.' }) })
  .meta({ id: 'ReadAllResult' });

export const pushTokenBody = z
  .strictObject({
    token: z.string().trim().min(20).max(4096).meta({ description: 'The FCM registration token.' }),
    platform: z.enum(['ANDROID', 'IOS']),
  })
  .meta({ id: 'RegisterPushToken' });
export type PushTokenBody = z.infer<typeof pushTokenBody>;

export const unregisterPushTokenBody = z
  .strictObject({ token: z.string().trim().min(1).max(4096) })
  .meta({ id: 'UnregisterPushToken' });

export const PushTokenResultSchema = z
  .object({ registered: z.boolean() })
  .meta({ id: 'PushTokenResult' });

export const NotificationPreferencesSchema = z
  .object({
    classReminders: z.boolean().meta({ description: 'Pushes before a class starts.' }),
    classChanges: z
      .boolean()
      .meta({ description: 'Pushes when a class is added, moved, started or cancelled.' }),
    announcements: z.boolean().meta({ description: 'Pushes for messages from the school.' }),
  })
  .meta({
    id: 'NotificationPreferences',
    description: 'Push only: the in-app list keeps everything. Account notices are always pushed.',
  });
export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;

export const updatePreferencesBody = z
  .strictObject({
    classReminders: z.boolean().optional(),
    classChanges: z.boolean().optional(),
    announcements: z.boolean().optional(),
  })
  .meta({ id: 'UpdateNotificationPreferences' });
export type UpdatePreferencesBody = z.infer<typeof updatePreferencesBody>;
