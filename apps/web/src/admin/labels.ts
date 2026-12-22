import type { Schemas } from '@/lib/api';
import type { Tone } from '@/views/parts';
import { when } from './uk-time';

/** The same plain English as the app's admin screens (admin_labels.dart). Change both together. */
export type Role = Schemas['Role'];
export type Status = Schemas['AccountStatus'];
export type PillTone = Tone | 'neutral';
export interface PillCopy {
  label: string;
  tone: PillTone;
}

export const ROLES: readonly Role[] = ['STUDENT', 'INSTRUCTOR', 'ADMIN'];

export const ROLE: Record<Role, string> = {
  STUDENT: 'Student',
  INSTRUCTOR: 'Instructor',
  ADMIN: 'Admin',
};

export const STATUS: Record<Status, PillCopy & { long: string }> = {
  PENDING_APPROVAL: { label: 'Waiting', long: 'Waiting for approval', tone: 'warning' },
  ACTIVE: { label: 'Active', long: 'Active', tone: 'success' },
  REJECTED: { label: 'Rejected', long: 'Rejected', tone: 'danger' },
  SUSPENDED: { label: 'Suspended', long: 'Suspended', tone: 'danger' },
  DEACTIVATED: { label: 'Deactivated', long: 'Deactivated', tone: 'neutral' },
};

export const MEETING: Record<Schemas['MeetingStatus'], PillCopy> = {
  SCHEDULED: { label: 'Scheduled', tone: 'info' },
  LIVE: { label: 'Live', tone: 'success' },
  ENDED: { label: 'Finished', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};

export const AUDIENCE: Record<Schemas['AnnouncementAudience'], string> = {
  EVERYONE: 'Everyone',
  STUDENTS: 'Students',
  INSTRUCTORS: 'Instructors',
  GROUP: 'One group',
};

export const rolesLabel = (roles: readonly Role[]) =>
  roles.length === 0
    ? 'No role'
    : ROLES.filter((role) => roles.includes(role))
        .map((role) => ROLE[role])
        .join(', ');

/** `1 student`, `3 people` */
export const countOf = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

type Named = { name: string | null } | null | undefined;

export const nameOf = (person: Named, missing = 'No name yet') => {
  const name = person?.name?.trim();
  return name === undefined || name === '' ? missing : name;
};

export const personName = (user: { name: string | null; erasedAt?: string | null }) =>
  user.erasedAt ? 'Erased account' : nameOf(user);

/** `60` → `1 hour`, `90` → `1 hour 30 min` */
export function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  const whole = countOf(hours, 'hour');
  return rest === 0 ? whole : `${whole} ${rest} min`;
}

/** `1440` → `1 day` */
export function reminder(minutes: number): string {
  if (minutes % 1440 === 0) return countOf(minutes / 1440, 'day');
  if (minutes % 60 === 0) return countOf(minutes / 60, 'hour');
  return `${minutes} minutes`;
}

export function deviceLabel(device: Schemas['AdminSession']['device']): string {
  if (!device) return 'Unknown device';
  if (device.platform === 'WEB') {
    return [device.model ?? 'Browser', device.osVersion].filter(Boolean).join(' · ');
  }
  const platform = { ANDROID: 'Android', IOS: 'iPhone or iPad' }[device.platform];
  const system = device.osVersion ? `${platform} ${device.osVersion}` : platform;
  return device.model ? `${device.model} · ${system}` : system;
}

const ENDED: Record<NonNullable<Schemas['SessionRevocationReason']>, string> = {
  LOGOUT: 'Signed out',
  ADMIN_REVOKED: 'Signed out by an admin',
  ACCOUNT_SUSPENDED: 'Account suspended',
  ACCOUNT_DEACTIVATED: 'Account deactivated',
  ACCOUNT_STATUS_CHANGED: 'Account status changed',
  REFRESH_TOKEN_REUSE: 'Ended for security',
  EXPIRED: 'Expired',
  SUPERSEDED: 'Signed in elsewhere',
};

export const sessionState = (session: Schemas['AdminSession']) =>
  session.active
    ? 'Signed in'
    : session.revocationReason
      ? ENDED[session.revocationReason]
      : 'Expired';

type Result = Schemas['AttendanceResult'];

export function resultPill(result: Result, needsReview: boolean): PillCopy {
  if (result === 'PRESENT') return { label: 'Present', tone: 'success' };
  if (result === 'ABSENT') return { label: 'Absent', tone: 'danger' };
  return needsReview
    ? { label: 'To check', tone: 'warning' }
    : { label: 'Pending', tone: 'neutral' };
}

export const percent = (value: number) => `${Math.floor(value)}%`;

/** `55 of 60 min`, whole minutes rounded down. */
export const attended = (seconds: number, classSeconds: number) =>
  `${Math.floor(seconds / 60)} of ${Math.floor(classSeconds / 60)} min`;

export function attendanceSummary({ state, totals }: Schemas['AttendanceMeeting']): string {
  if (state === 'LIVE') return 'In progress';
  if (state === 'CALCULATING') return 'Working out results';
  if (state === 'NOT_STARTED') return 'Not started';
  if (totals.students === 0) return 'No students';
  return totals.pending === totals.students
    ? `${countOf(totals.students, 'student')}, results pending`
    : `${totals.present} of ${totals.students} present`;
}

const ACTIONS: Record<string, string> = {
  'account.registered': 'Registered',
  'account.approved': 'Approved account',
  'account.rejected': 'Rejected registration',
  'account.suspended': 'Suspended account',
  'account.reactivated': 'Reactivated account',
  'account.deactivated': 'Deactivated account',
  'account.erased': 'Erased personal data',
  'user.data_exported': 'Exported personal data',
  'user.created': 'Created account',
  'user.updated': 'Changed details',
  'role.assigned': 'Gave a role',
  'role.removed': 'Removed a role',
  'session.revoked': 'Signed out a device',
  'group.created': 'Created group',
  'group.updated': 'Changed group',
  'group.archived': 'Archived group',
  'group.restored': 'Restored group',
  'enrollment.added': 'Enrolled student',
  'enrollment.removed': 'Removed student from group',
  'instructor.assigned': 'Assigned instructor',
  'instructor.unassigned': 'Unassigned instructor',
  'meeting.created': 'Created class',
  'meeting.updated': 'Changed class',
  'meeting.cancelled': 'Cancelled class',
  'meeting.started': 'Started class',
  'meeting.ended': 'Ended class',
  'meeting.locked': 'Locked class',
  'meeting.unlocked': 'Unlocked class',
  'participant.muted': 'Muted a student',
  'participant.all_muted': 'Muted all students',
  'participant.permissions_changed': 'Changed what a student can use',
  'participant.removed': 'Removed a student from class',
  'participant.banned': 'Removed and blocked a student',
  'participant.unbanned': 'Let a student back in',
  'attendance.corrected': 'Corrected attendance',
  'join_code.rotated': 'New join code',
  'join_code.revoked': 'Revoked join code',
  'platform_setting.updated': 'Changed a setting',
};

export const actionLabel = (action: string) => ACTIONS[action] ?? action;

export function actorLabel(entry: Schemas['AuditLogEntry']): string {
  if (entry.actor) return nameOf(entry.actor);
  return entry.systemActor?.startsWith('cli:') ? 'Command line' : 'System';
}

/** `Changed by Priya Shah, Tue 8 Dec, 18:30.` */
export const changedLine = (at: string, by: Named) =>
  `Changed ${by ? `by ${nameOf(by)}, ` : ''}${when(at)}.`;
