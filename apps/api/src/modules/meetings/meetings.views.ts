import type { MeetingStatus, MeetingType, Prisma } from '../../generated/prisma/client.js';
import { toLocalDateTime } from '../../shared/time/zoned-time.js';
import { withoutPhoto, type PersonWithPhoto } from '../users/profile-photo.service.js';

/**
 * What callers see of a meeting, and the Prisma select that loads exactly that. Join codes are
 * never part of a view: only whether one is active, and when it was made.
 */

interface PersonRef {
  id: string;
  name: string | null;
}

const personRef = { select: { id: true, name: true } } as const;

export const meetingSelect = {
  id: true,
  title: true,
  description: true,
  type: true,
  status: true,
  startsAt: true,
  endsAt: true,
  startedAt: true,
  endedAt: true,
  cancelledAt: true,
  cancellationReason: true,
  capacity: true,
  allowStudentMic: true,
  allowStudentCamera: true,
  allowStudentScreenShare: true,
  lockedAt: true,
  groupId: true,
  hostId: true,
  createdAt: true,
  group: { select: { id: true, name: true, status: true } },
  host: personRef,
  createdBy: personRef,
} as const satisfies Prisma.MeetingSelect;

export type MeetingRow = Prisma.MeetingGetPayload<{ select: typeof meetingSelect }>;

export interface MeetingSummaryView {
  id: string;
  title: string;
  type: MeetingType;
  status: MeetingStatus;
  startsAt: Date;
  endsAt: Date;
  startsAtLocal: string;
  endsAtLocal: string;
  timeZone: string;
  durationMinutes: number;
  startedAt: Date | null;
  endedAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  group: { id: string; name: string };
  host: PersonRef;
}

export interface JoinCodeStatusView {
  active: boolean;
  createdAt: Date | null;
}

export interface MeetingViewer {
  canManage: boolean;
  canRotateJoinCode: boolean;
  canRevokeJoinCode: boolean;
  joinsAsHost: boolean;
}

export interface MeetingDetailView extends MeetingSummaryView {
  host: PersonWithPhoto;
  description: string | null;
  locked: boolean;
  settings: {
    capacity: number | null;
    effectiveCapacity: number;
    allowStudentMic: boolean;
    allowStudentCamera: boolean;
    allowStudentScreenShare: boolean;
  };
  createdBy: PersonRef;
  createdAt: Date;
  joinCode: JoinCodeStatusView | null;
  viewer: MeetingViewer;
  features: { videoEnabled: boolean };
}

export function toMeetingSummary(row: MeetingRow, timeZone: string): MeetingSummaryView {
  return {
    id: row.id,
    title: row.title,
    type: row.type,
    status: row.status,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    startsAtLocal: toLocalDateTime(row.startsAt, timeZone),
    endsAtLocal: toLocalDateTime(row.endsAt, timeZone),
    timeZone,
    durationMinutes: Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / 60_000),
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    group: { id: row.group.id, name: row.group.name },
    host: row.host,
  };
}

export function toMeetingDetail(
  row: MeetingRow,
  extra: {
    timeZone: string;
    defaultCapacity: number;
    joinCode: JoinCodeStatusView | null;
    viewer: MeetingViewer;
    videoEnabled: boolean;
  },
): MeetingDetailView {
  return {
    ...toMeetingSummary(row, extra.timeZone),
    host: withoutPhoto(row.host),
    description: row.description,
    locked: row.status === 'LIVE' && row.lockedAt !== null,
    settings: {
      capacity: row.capacity,
      effectiveCapacity: row.capacity ?? extra.defaultCapacity,
      allowStudentMic: row.allowStudentMic,
      allowStudentCamera: row.allowStudentCamera,
      allowStudentScreenShare: row.allowStudentScreenShare,
    },
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    joinCode: extra.joinCode,
    viewer: extra.viewer,
    features: { videoEnabled: extra.videoEnabled },
  };
}
