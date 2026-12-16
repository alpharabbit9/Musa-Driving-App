/**
 * What each notification says (plan.md Phase 7). UK English, short enough for a lock screen.
 * Times are always London clock times and say so.
 *
 * Nothing sensitive goes in a title, a body or `data`: no join code, no phone number, no
 * reason typed by an admin. The app shows the details once the person opens it.
 */

export const NotificationType = {
  ACCOUNT_APPROVED: 'account.approved',
  ACCOUNT_REJECTED: 'account.rejected',
  ACCOUNT_SUSPENDED: 'account.suspended',
  /** To admins: someone is waiting for approval. */
  REGISTRATION_SUBMITTED: 'registration.submitted',
  MEETING_SCHEDULED: 'meeting.scheduled',
  /** An instant class started now. */
  MEETING_STARTED: 'meeting.started',
  MEETING_RESCHEDULED: 'meeting.rescheduled',
  MEETING_CANCELLED: 'meeting.cancelled',
  MEETING_REMINDER: 'meeting.reminder',
  ANNOUNCEMENT: 'announcement',
} as const;

export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];

/**
 * The push preference that mutes a type (Settings → Notifications). `account` can't be muted:
 * those notices tell people they can, or can no longer, use the app.
 */
export type NotificationCategory = 'account' | 'reminders' | 'changes' | 'announcements';

export const CATEGORY_OF: Record<NotificationType, NotificationCategory> = {
  'account.approved': 'account',
  'account.rejected': 'account',
  'account.suspended': 'account',
  'registration.submitted': 'account',
  'meeting.scheduled': 'changes',
  'meeting.started': 'changes',
  'meeting.rescheduled': 'changes',
  'meeting.cancelled': 'changes',
  'meeting.reminder': 'reminders',
  announcement: 'announcements',
};

export interface NotificationContent {
  type: NotificationType;
  title: string;
  body: string;
  /**
   * What the app needs to open the right screen, and for a class what its card shows (name,
   * group, times). Strings only.
   */
  data: Record<string, string>;
}

const TIME_ZONE = 'Europe/London';

const dayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const dateKeyFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** "Wed 9 Dec" (London). */
export function ukDay(instant: Date): string {
  return dayFormat.format(instant).replace(',', '');
}

/** "18:00" (London, 24-hour). */
export function ukTime(instant: Date): string {
  return timeFormat.format(instant);
}

/** "Today", "Tomorrow" or "Wed 9 Dec", relative to `now` in London. */
export function ukRelativeDay(instant: Date, now: Date): string {
  const day = dateKeyFormat.format(instant);
  if (day === dateKeyFormat.format(now)) return 'Today';
  if (day === dateKeyFormat.format(new Date(now.getTime() + 24 * 3600 * 1000))) return 'Tomorrow';
  return ukDay(instant);
}

export interface MeetingFacts {
  id: string;
  title: string;
  groupName: string;
  startsAt: Date;
  endsAt: Date;
}

function meetingData(type: NotificationType, meeting: MeetingFacts): NotificationContent['data'] {
  return {
    type,
    meetingId: meeting.id,
    meetingTitle: meeting.title,
    groupName: meeting.groupName,
    startsAt: meeting.startsAt.toISOString(),
    endsAt: meeting.endsAt.toISOString(),
  };
}

export const content = {
  accountApproved(): NotificationContent {
    return {
      type: NotificationType.ACCOUNT_APPROVED,
      title: 'You’re approved',
      body: 'Your account is ready. Open the app to sign in and see your classes.',
      data: { type: NotificationType.ACCOUNT_APPROVED },
    };
  },

  accountRejected(): NotificationContent {
    return {
      type: NotificationType.ACCOUNT_REJECTED,
      title: 'Registration not approved',
      body: 'Open the app to see why, or contact the school.',
      data: { type: NotificationType.ACCOUNT_REJECTED },
    };
  },

  accountSuspended(): NotificationContent {
    return {
      type: NotificationType.ACCOUNT_SUSPENDED,
      title: 'Account suspended',
      body: 'Open the app for details, or contact the school.',
      data: { type: NotificationType.ACCOUNT_SUSPENDED },
    };
  },

  registrationSubmitted(): NotificationContent {
    return {
      type: NotificationType.REGISTRATION_SUBMITTED,
      title: 'New registration',
      body: 'Someone is waiting for approval.',
      data: { type: NotificationType.REGISTRATION_SUBMITTED },
    };
  },

  meetingScheduled(meeting: MeetingFacts): NotificationContent {
    return {
      type: NotificationType.MEETING_SCHEDULED,
      title: `New class: ${meeting.title}`,
      body: `${ukDay(meeting.startsAt)}, ${ukTime(meeting.startsAt)}–${ukTime(meeting.endsAt)} (UK time) · ${meeting.groupName}`,
      data: meetingData(NotificationType.MEETING_SCHEDULED, meeting),
    };
  },

  meetingStarted(meeting: MeetingFacts): NotificationContent {
    return {
      type: NotificationType.MEETING_STARTED,
      title: `Class started: ${meeting.title}`,
      body: `${meeting.groupName} has a class now, until ${ukTime(meeting.endsAt)} (UK time).`,
      data: meetingData(NotificationType.MEETING_STARTED, meeting),
    };
  },

  meetingRescheduled(meeting: MeetingFacts): NotificationContent {
    return {
      type: NotificationType.MEETING_RESCHEDULED,
      title: `Class time changed: ${meeting.title}`,
      body: `Now ${ukDay(meeting.startsAt)}, ${ukTime(meeting.startsAt)}–${ukTime(meeting.endsAt)} (UK time) · ${meeting.groupName}`,
      data: meetingData(NotificationType.MEETING_RESCHEDULED, meeting),
    };
  },

  meetingCancelled(meeting: MeetingFacts): NotificationContent {
    return {
      type: NotificationType.MEETING_CANCELLED,
      title: `Class cancelled: ${meeting.title}`,
      body: `${ukDay(meeting.startsAt)}, ${ukTime(meeting.startsAt)} (UK time) won’t go ahead. Open the app for details.`,
      data: meetingData(NotificationType.MEETING_CANCELLED, meeting),
    };
  },

  meetingReminder(meeting: MeetingFacts, now: Date): NotificationContent {
    return {
      type: NotificationType.MEETING_REMINDER,
      title: `Class reminder: ${meeting.title}`,
      body: `${ukRelativeDay(meeting.startsAt, now)} at ${ukTime(meeting.startsAt)} (UK time) · ${meeting.groupName}`,
      data: meetingData(NotificationType.MEETING_REMINDER, meeting),
    };
  },

  announcement(input: { id: string; title: string; body: string }): NotificationContent {
    return {
      type: NotificationType.ANNOUNCEMENT,
      title: input.title,
      body: input.body,
      data: { type: NotificationType.ANNOUNCEMENT, announcementId: input.id },
    };
  },
};
