import { z } from 'zod';
import { pageQuerySchema } from '../../shared/http/pagination.js';
import { SETTING_LIMITS, settingSchemas } from '../../shared/settings/platform-settings.js';
import { isoDateTime } from '../auth/auth.schemas.js';
import { PersonRefSchema } from './admin.schemas.js';

/**
 * Announcements (A7), delivery status and platform settings (A5), plan.md Phase 7.
 */

export const AnnouncementAudienceSchema = z
  .enum(['EVERYONE', 'STUDENTS', 'INSTRUCTORS', 'GROUP'])
  .meta({ id: 'AnnouncementAudience' });

const oneLine = (max: number, label: string) =>
  z
    .string()
    .transform((value) => value.trim().replace(/\s+/g, ' '))
    .pipe(
      z
        .string()
        .min(2, `Write a ${label} of 2 characters or more.`)
        .max(max, `Use ${max.toString()} characters or fewer.`),
    );

export const createAnnouncementBody = z
  .strictObject({
    title: oneLine(120, 'title').meta({ example: 'Office closed on Friday' }),
    body: z
      .string()
      .trim()
      .min(2, 'Write a message of 2 characters or more.')
      .max(1000, 'Use 1,000 characters or fewer.')
      .meta({ example: 'There are no classes this Friday. See you next week.' }),
    audience: AnnouncementAudienceSchema,
    groupId: z.uuid().optional().meta({ description: 'Required when audience is GROUP.' }),
  })
  .superRefine((body, ctx) => {
    if (body.audience === 'GROUP' && !body.groupId) {
      ctx.addIssue({ code: 'custom', path: ['groupId'], message: 'Choose a group.' });
    }
    if (body.audience !== 'GROUP' && body.groupId) {
      ctx.addIssue({
        code: 'custom',
        path: ['groupId'],
        message: 'Only an announcement to a group names one.',
      });
    }
  })
  .meta({ id: 'CreateAnnouncement' });
export type CreateAnnouncementBody = z.infer<typeof createAnnouncementBody>;

export const announcementIdParams = z.object({ announcementId: z.uuid() });
export const announcementsQuery = pageQuerySchema;

export const DeliveryStatsSchema = z
  .object({
    recipients: z.number().int().meta({ description: 'People who got it in the app.' }),
    read: z.number().int(),
    pushed: z.number().int().meta({ description: 'People whose phone accepted a push.' }),
    pending: z.number().int().meta({ description: 'Pushes still on their way.' }),
    failed: z.number().int().meta({ description: 'People whose every push failed.' }),
    noPush: z.number().int().meta({
      description: 'People with no push: notifications muted, no phone registered, or push off.',
    }),
  })
  .meta({ id: 'DeliveryStats' });

export const AnnouncementSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    body: z.string(),
    audience: AnnouncementAudienceSchema,
    group: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    createdBy: PersonRefSchema,
    createdAt: isoDateTime,
    dispatchedAt: isoDateTime.nullable().meta({ description: 'Null while it is being sent.' }),
    stats: DeliveryStatsSchema,
  })
  .meta({ id: 'Announcement' });

export const NotificationsSummarySchema = z
  .object({
    pushProvider: z
      .enum(['fcm', 'log', 'none'])
      .meta({ description: 'none: pushes are not configured and are skipped.' }),
    last7Days: z.object({
      notifications: z.number().int(),
      pushSent: z.number().int(),
      pushPending: z.number().int(),
      pushFailed: z.number().int(),
      pushSkipped: z.number().int(),
    }),
    activeDevices: z.number().int().meta({ description: 'Phones registered for push.' }),
  })
  .meta({ id: 'NotificationsSummary' });

// Settings ------------------------------------------------------------------------------------

export const PlatformSettingsValuesSchema = z
  .object({
    attendanceThresholdPercent: z.number().int().nullable().meta({
      description: 'Share of a class a student must attend to count as present. Null: not set.',
    }),
    reminderOffsetsMinutes: z
      .array(z.number().int())
      .meta({ description: 'Minutes before a class that reminders go out, largest first.' }),
    meetingCapacityDefault: z.number().int(),
    videoEnabled: z.boolean(),
    notificationRetentionDays: z
      .number()
      .int()
      .meta({ description: 'In-app notifications older than this are deleted.' }),
    sessionRetentionDays: z
      .number()
      .int()
      .meta({ description: 'Ended sessions are kept this long for admins, then deleted.' }),
    securityEventRetentionDays: z
      .number()
      .int()
      .meta({ description: 'Security events older than this are deleted.' }),
    rejectedAccountRetentionDays: z.number().int().meta({
      description: "A rejected applicant's name and number are erased after this many days.",
    }),
  })
  .meta({ id: 'PlatformSettingsValues' });

export const PlatformSettingsSchema = z
  .object({
    values: PlatformSettingsValuesSchema,
    defaults: PlatformSettingsValuesSchema,
    updated: z
      .record(z.string(), z.object({ at: isoDateTime, by: PersonRefSchema.nullable() }))
      .meta({ description: 'Per setting: when it last changed and who changed it.' }),
    limits: z.object({
      maxReminders: z.number().int(),
      minReminderMinutes: z.number().int(),
      maxReminderMinutes: z.number().int(),
      maxCapacity: z.number().int(),
      retention: z.record(z.string(), z.object({ min: z.number().int(), max: z.number().int() })),
    }),
    videoAvailable: z.boolean().meta({
      description: 'False until video classes exist (Phase 10): video can’t be turned on.',
    }),
  })
  .meta({ id: 'PlatformSettings' });

export const updateSettingsBody = z
  .strictObject({
    attendanceThresholdPercent: settingSchemas.attendanceThresholdPercent.optional(),
    reminderOffsetsMinutes: settingSchemas.reminderOffsetsMinutes.optional(),
    meetingCapacityDefault: settingSchemas.meetingCapacityDefault.optional(),
    videoEnabled: settingSchemas.videoEnabled.optional(),
    notificationRetentionDays: settingSchemas.notificationRetentionDays.optional(),
    sessionRetentionDays: settingSchemas.sessionRetentionDays.optional(),
    securityEventRetentionDays: settingSchemas.securityEventRetentionDays.optional(),
    rejectedAccountRetentionDays: settingSchemas.rejectedAccountRetentionDays.optional(),
  })
  .meta({ id: 'UpdatePlatformSettings' });
export type UpdateSettingsBody = z.infer<typeof updateSettingsBody>;

export const SETTINGS_LIMITS_VIEW = SETTING_LIMITS;
