import type { Database } from '../../infrastructure/database/prisma.js';
import {
  identityForUser,
  type PublishCapabilities,
  type RoomModeration,
} from '../../infrastructure/livekit/livekit.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { mapLimit } from '../../shared/async/map-limit.js';
import { activeRestrictions, studentCapabilities } from './class-students.js';

/**
 * Keeps people out of a live room once they may no longer be in it (SECURITY §7.11, §7.15).
 *
 * A room ticket lasts ten minutes and LiveKit checks nothing but its signature, so on its own a
 * ticket would outlive the decision it was based on: someone removed for good, suspended,
 * signed out by an admin or taken out of the group could stay connected, or come back with the
 * ticket they already had. So access is checked again, from the database:
 *
 * - each time LiveKit reports that someone joined (the webhook);
 * - when an admin or host changes something that could end a person's access;
 * - every couple of minutes by the worker for live classes, in case LiveKit didn't answer.
 *
 * The lock is not checked: it stops new tickets, and a student whose phone changes network
 * mid-class must not be thrown out by it.
 */

export type RoomDenial =
  'MEETING_NOT_LIVE' | 'ACCOUNT_NOT_ACTIVE' | 'SIGNED_OUT' | 'NOT_IN_GROUP' | 'BANNED';

export interface RoomGuardDeps {
  db: Database;
  logger: AppLogger;
  rooms: Pick<RoomModeration, 'remove' | 'setCapabilities' | 'sessionInRoom'>;
  now: () => Date;
}

/** Tells the live rooms that someone's access may have changed. Never throws. */
export type AccessChanged = (userId: string) => Promise<void>;

const meetingSelect = {
  id: true,
  status: true,
  groupId: true,
  providerRoomName: true,
  allowStudentMic: true,
  allowStudentCamera: true,
  allowStudentScreenShare: true,
} as const;

interface GuardedMeeting {
  id: string;
  status: string;
  groupId: string;
  providerRoomName: string | null;
  allowStudentMic: boolean;
  allowStudentCamera: boolean;
  allowStudentScreenShare: boolean;
}

/** Why this person may not be in the room, or what they may publish (null: a host, anything). */
type Verdict =
  | { denial: RoomDenial }
  | {
      denial: null;
      capabilities: PublishCapabilities | null;
      /** Their sign-ins that still work. */
      sessionIds: string[];
    };

const ROOMS_AT_ONCE = 5;

export class RoomGuard {
  constructor(private readonly deps: RoomGuardDeps) {}

  /**
   * LiveKit says this person joined. Throws if LiveKit can't be told to remove them, so the
   * webhook fails and LiveKit sends it again.
   *
   * `sessionId` is the sign-in their ticket was made for. Being signed in somewhere else as well
   * doesn't make a signed-out phone's old ticket good again.
   */
  async joined(roomName: string, userId: string, sessionId?: string): Promise<RoomDenial | null> {
    const meeting = await this.deps.db.meeting.findUnique({
      where: { providerRoomName: roomName },
      select: meetingSelect,
    });
    if (!meeting) return null; // Not one of our classes.
    let verdict = await this.check(meeting, userId);
    if (!verdict.denial && sessionId && !verdict.sessionIds.includes(sessionId)) {
      verdict = { denial: 'SIGNED_OUT' };
    }
    if (verdict.denial) {
      await this.remove(meeting, userId, verdict.denial);
    } else if (verdict.capabilities) {
      // The ticket may be older than a block or a change to what students can use.
      await this.deps.rooms.setCapabilities(
        roomName,
        new Map([[identityForUser(userId), verdict.capabilities]]),
      );
    }
    return verdict.denial;
  }

  /** Something about this person's access changed: take them out of any class they've lost. */
  accessChanged: AccessChanged = async (userId) => {
    try {
      const live = await this.deps.db.meeting.findMany({
        where: { status: 'LIVE', providerRoomName: { not: null } },
        select: meetingSelect,
      });
      await mapLimit(live, ROOMS_AT_ONCE, async (meeting) => {
        const denial = await this.checkInRoom(meeting, userId);
        if (denial) await this.remove(meeting, userId, denial);
      });
    } catch (err) {
      // The change itself is saved; the worker's next sweep tries again.
      this.deps.logger.error({ err, userId }, 'Could not check live classes after a change');
    }
  };

  /** Checks everyone recorded as being in this class now (the worker's safety net). */
  async sweep(meetingId: string): Promise<number> {
    const meeting = await this.deps.db.meeting.findUnique({
      where: { id: meetingId },
      select: {
        ...meetingSelect,
        attendance: { where: { leftAt: null }, distinct: ['userId'], select: { userId: true } },
      },
    });
    if (meeting?.status !== 'LIVE' || !meeting.providerRoomName) return 0;
    const removed = await mapLimit(meeting.attendance, ROOMS_AT_ONCE, async ({ userId }) => {
      const denial = await this.checkInRoom(meeting, userId);
      if (denial) await this.remove(meeting, userId, denial);
      return denial !== null;
    });
    return removed.filter(Boolean).length;
  }

  /** `check`, for someone already in the room: is the sign-in they came in with still good? */
  private async checkInRoom(meeting: GuardedMeeting, userId: string): Promise<RoomDenial | null> {
    const verdict = await this.check(meeting, userId);
    if (verdict.denial) return verdict.denial;
    // Only hosts can have two sign-ins, so only for them is there anything to ask LiveKit.
    if (verdict.capabilities || !meeting.providerRoomName) return null;
    const inRoom = await this.deps.rooms.sessionInRoom(
      meeting.providerRoomName,
      identityForUser(userId),
    );
    return inRoom && !verdict.sessionIds.includes(inRoom) ? 'SIGNED_OUT' : null;
  }

  private async check(meeting: GuardedMeeting, userId: string): Promise<Verdict> {
    if (meeting.status !== 'LIVE') return { denial: 'MEETING_NOT_LIVE' };
    const now = this.deps.now();
    const user = await this.deps.db.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        roles: { select: { role: { select: { name: true } } } },
        sessions: {
          where: { revokedAt: null, expiresAt: { gt: now }, scope: 'FULL' },
          select: { id: true },
        },
        assignments: {
          where: { groupId: meeting.groupId, status: 'ACTIVE' },
          select: { id: true },
        },
        enrollments: {
          where: { groupId: meeting.groupId, status: 'ACTIVE' },
          select: { id: true },
        },
        meetingAccess: {
          where: { meetingId: meeting.id, status: 'GRANTED' },
          select: { id: true },
        },
      },
    });
    if (user?.status !== 'ACTIVE') return { denial: 'ACCOUNT_NOT_ACTIVE' };
    if (user.sessions.length === 0) return { denial: 'SIGNED_OUT' };

    const roles = new Set(user.roles.map((entry) => entry.role.name));
    const host = roles.has('ADMIN') || (roles.has('INSTRUCTOR') && user.assignments.length > 0);
    const sessionIds = user.sessions.map((session) => session.id);
    if (host) return { denial: null, capabilities: null, sessionIds };

    const student =
      roles.has('STUDENT') && (user.enrollments.length > 0 || user.meetingAccess.length > 0);
    if (!student) return { denial: 'NOT_IN_GROUP' };

    const restrictions =
      (await activeRestrictions(this.deps.db, meeting.id, now, userId)).get(userId) ?? [];
    if (restrictions.includes('BANNED')) return { denial: 'BANNED' };
    return {
      denial: null,
      capabilities: studentCapabilities(meeting, restrictions),
      sessionIds,
    };
  }

  private async remove(meeting: GuardedMeeting, userId: string, denial: RoomDenial): Promise<void> {
    if (!meeting.providerRoomName) return;
    const { inRoom } = await this.deps.rooms.remove(
      meeting.providerRoomName,
      identityForUser(userId),
    );
    if (inRoom) {
      this.deps.logger.info(
        { meetingId: meeting.id, userId, denial },
        'Disconnected someone who may no longer be in this class',
      );
    }
  }
}
