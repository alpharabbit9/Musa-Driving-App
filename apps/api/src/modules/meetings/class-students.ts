import type { MeetingRestrictionType } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import type { DbClient } from '../../infrastructure/database/transaction.js';
import {
  identityForUser,
  roomNameForMeeting,
  type PublishCapabilities,
  type RoomModeration,
} from '../../infrastructure/livekit/livekit.js';

/**
 * What students may publish in a class (plan.md Phase 11): the class's own settings, less
 * anything a host has blocked for that student. Used for the room token at join and to change
 * people already in the room, so both always agree.
 */

export interface StudentMediaSettings {
  allowStudentMic: boolean;
  allowStudentCamera: boolean;
  allowStudentScreenShare: boolean;
}

export function studentCapabilities(
  settings: StudentMediaSettings,
  restrictions: readonly MeetingRestrictionType[],
): PublishCapabilities {
  return {
    mic: settings.allowStudentMic && !restrictions.includes('MIC_BLOCKED'),
    camera: settings.allowStudentCamera && !restrictions.includes('CAMERA_BLOCKED'),
    screenShare: settings.allowStudentScreenShare && !restrictions.includes('SCREEN_SHARE_BLOCKED'),
  };
}

/** The restrictions in force now, by student. */
export async function activeRestrictions(
  db: DbClient,
  meetingId: string,
  now: Date,
  userId?: string,
): Promise<Map<string, MeetingRestrictionType[]>> {
  const rows = await db.meetingRestriction.findMany({
    where: {
      meetingId,
      ...(userId ? { userId } : {}),
      liftedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: { userId: true, type: true },
  });
  const byUser = new Map<string, MeetingRestrictionType[]>();
  for (const row of rows) {
    byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row.type]);
  }
  return byUser;
}

/**
 * Everyone who joins this class as a student: enrolled or given access, and not one of its
 * hosts (admins, and instructors assigned to its group).
 */
export async function studentIdsOf(
  db: DbClient,
  meeting: { id: string; groupId: string },
): Promise<string[]> {
  const rows = await db.user.findMany({
    where: {
      OR: [
        { enrollments: { some: { groupId: meeting.groupId, status: 'ACTIVE' } } },
        { meetingAccess: { some: { meetingId: meeting.id, status: 'GRANTED' } } },
      ],
      NOT: [
        { roles: { some: { role: { name: 'ADMIN' } } } },
        { assignments: { some: { groupId: meeting.groupId, status: 'ACTIVE' } } },
      ],
    },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/** Brings the students in the live room into line with the class's settings and their blocks. */
export async function applyStudentCapabilities(
  deps: { db: Database; rooms: RoomModeration; now: () => Date },
  meetingId: string,
  onlyUserId?: string,
): Promise<{ updated: number }> {
  const meeting = await deps.db.meeting.findUniqueOrThrow({
    where: { id: meetingId },
    select: {
      id: true,
      groupId: true,
      allowStudentMic: true,
      allowStudentCamera: true,
      allowStudentScreenShare: true,
    },
  });
  const [userIds, blocks] = await Promise.all([
    onlyUserId ? [onlyUserId] : studentIdsOf(deps.db, meeting),
    activeRestrictions(deps.db, meetingId, deps.now(), onlyUserId),
  ]);
  const capabilities = new Map(
    userIds.map((id) => [identityForUser(id), studentCapabilities(meeting, blocks.get(id) ?? [])]),
  );
  return deps.rooms.setCapabilities(roomNameForMeeting(meetingId), capabilities);
}
