import { z } from 'zod';
import type { DbClient } from '../../infrastructure/database/transaction.js';

/**
 * Admin-editable platform settings (plan.md §3.4, A5 screen, Phase 7). Each setting has a
 * default, so the platform works before anyone saves one; a stored value that no longer
 * passes validation falls back to its default rather than breaking a request.
 */

export const SETTING_LIMITS = {
  /** Reminder offsets: up to 3, each from 5 minutes to 7 days before the class. */
  maxReminders: 3,
  minReminderMinutes: 5,
  maxReminderMinutes: 7 * 24 * 60,
  maxCapacity: 1000,
  /**
   * Data retention in days (plan.md Phase 8, UK GDPR storage limitation). Applied by the
   * daily cleanup job. Minimums keep enough history for support and security reviews.
   */
  retention: {
    notificationRetentionDays: { min: 30, max: 1825 },
    sessionRetentionDays: { min: 30, max: 730 },
    securityEventRetentionDays: { min: 90, max: 1825 },
    rejectedAccountRetentionDays: { min: 30, max: 730 },
  },
} as const;

const retentionDays = (key: keyof typeof SETTING_LIMITS.retention) => {
  const { min, max } = SETTING_LIMITS.retention[key];
  const message = `Use a number of days from ${min.toString()} to ${max.toString()}.`;
  return z.number().int().min(min, message).max(max, message);
};

/**
 * Video classes arrive in Phase 10. Until the server can run them, `videoEnabled` can't be
 * switched on: the app would show an "Enter class" button with nothing behind it.
 */
export const VIDEO_AVAILABLE = false as boolean;

export const reminderOffsetsSchema = z
  .array(
    z
      .number()
      .int()
      .min(SETTING_LIMITS.minReminderMinutes, 'A reminder must be at least 5 minutes before.')
      .max(SETTING_LIMITS.maxReminderMinutes, 'A reminder can be at most 7 days before.'),
  )
  .max(SETTING_LIMITS.maxReminders, 'Choose up to 3 reminders.')
  .refine((values) => new Set(values).size === values.length, 'Each reminder must be different.')
  .transform((values) => [...values].sort((a, b) => b - a));

export const settingSchemas = {
  /**
   * Minimum share of a class's live time a student must attend to count as present
   * (plan.md A4). No default: until an admin sets it, results show as pending.
   */
  attendanceThresholdPercent: z
    .number()
    .int()
    .min(1, 'Use a percentage from 1 to 100.')
    .max(100, 'Use a percentage from 1 to 100.')
    .nullable(),
  /** Minutes before a scheduled class that students and the host are reminded. */
  reminderOffsetsMinutes: reminderOffsetsSchema,
  /** Students allowed in a class that sets no capacity of its own. */
  meetingCapacityDefault: z
    .number()
    .int()
    .min(1, 'Allow at least 1 student.')
    .max(SETTING_LIMITS.maxCapacity, 'Use 1,000 or fewer.'),
  /** Off until Phase 10: the app hides "Enter class" (plan.md §3.4). */
  videoEnabled: z.boolean(),
  /** In-app notifications (and their push records) older than this are deleted. */
  notificationRetentionDays: retentionDays('notificationRetentionDays'),
  /** Signed-out or expired sessions stay visible to admins this long, then are deleted. */
  sessionRetentionDays: retentionDays('sessionRetentionDays'),
  /** Security events (failed codes, token reuse) older than this are deleted. */
  securityEventRetentionDays: retentionDays('securityEventRetentionDays'),
  /** A rejected applicant's name and number are erased this long after the rejection. */
  rejectedAccountRetentionDays: retentionDays('rejectedAccountRetentionDays'),
} as const;

export type SettingKey = keyof typeof settingSchemas;

export interface PlatformSettings {
  attendanceThresholdPercent: number | null;
  reminderOffsetsMinutes: number[];
  meetingCapacityDefault: number;
  videoEnabled: boolean;
  notificationRetentionDays: number;
  sessionRetentionDays: number;
  securityEventRetentionDays: number;
  rejectedAccountRetentionDays: number;
}

export const PLATFORM_SETTING_DEFAULTS: PlatformSettings = {
  attendanceThresholdPercent: null,
  reminderOffsetsMinutes: [24 * 60, 60],
  meetingCapacityDefault: 150,
  videoEnabled: false,
  notificationRetentionDays: 365,
  sessionRetentionDays: 90,
  securityEventRetentionDays: 365,
  rejectedAccountRetentionDays: 180,
};

export const SETTING_KEYS = Object.keys(settingSchemas) as SettingKey[];

export const PlatformSettingKey = {
  VIDEO_ENABLED: 'videoEnabled',
  MEETING_CAPACITY_DEFAULT: 'meetingCapacityDefault',
  REMINDER_OFFSETS: 'reminderOffsetsMinutes',
  ATTENDANCE_THRESHOLD: 'attendanceThresholdPercent',
} as const satisfies Record<string, SettingKey>;

export interface StoredSettings {
  values: PlatformSettings;
  /** When each saved setting last changed, and by whom. Absent: still the default. */
  updated: Partial<Record<SettingKey, { at: Date; byId: string | null }>>;
}

/** Reads every setting; a missing or malformed value falls back to its default. */
export async function readPlatformSettings(db: DbClient): Promise<StoredSettings> {
  const rows = await db.platformSetting.findMany({
    where: { key: { in: SETTING_KEYS } },
    select: { key: true, value: true, updatedAt: true, updatedById: true },
  });
  const values: PlatformSettings = {
    ...PLATFORM_SETTING_DEFAULTS,
    reminderOffsetsMinutes: [...PLATFORM_SETTING_DEFAULTS.reminderOffsetsMinutes],
  };
  const updated: StoredSettings['updated'] = {};
  for (const row of rows) {
    const key = row.key as SettingKey;
    const parsed = settingSchemas[key].safeParse(row.value);
    if (!parsed.success) continue;
    (values as unknown as Record<SettingKey, unknown>)[key] = parsed.data;
    updated[key] = { at: row.updatedAt, byId: row.updatedById };
  }
  return { values, updated };
}

/** The settings meetings depend on (kept for the meetings module). */
export interface MeetingPlatformSettings {
  videoEnabled: boolean;
  meetingCapacityDefault: number;
}

export async function readMeetingSettings(db: DbClient): Promise<MeetingPlatformSettings> {
  const { values } = await readPlatformSettings(db);
  return {
    videoEnabled: values.videoEnabled,
    meetingCapacityDefault: values.meetingCapacityDefault,
  };
}
