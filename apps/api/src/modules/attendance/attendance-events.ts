import type { WebhookEvent } from 'livekit-server-sdk';
import type { ProviderEventStatus } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  isUniqueViolation,
  withTransaction,
  type Tx,
} from '../../infrastructure/database/transaction.js';
import { userIdFromIdentity } from '../../infrastructure/livekit/livekit.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { lockMeetingAttendance, recalculateAttendance } from './attendance-summaries.js';

/**
 * Turns verified LiveKit webhooks into attendance intervals (ATTENDANCE_SYSTEM §4, plan.md
 * Phase 11). The caller has already checked the signature and freshness.
 *
 * - Every event is stored once, keyed by LiveKit's event id. A repeat (LiveKit retries until it
 *   gets a 2xx) is acknowledged without a second side effect.
 * - The room name leads to the class (`meetings.provider_room_name`, set by the server) and the
 *   identity to the account (`user:<id>`, set by the server in the token). Anything else is
 *   recorded as IGNORED, never guessed.
 * - One interval per LiveKit connection (participant SID). A reconnect is a new connection, so
 *   a new interval: the old one is never overwritten (§3).
 * - Events for one class are applied one at a time (an advisory lock per class), so a join and
 *   a leave that arrive together can't both open an interval.
 *
 * Ordering (§4: "a disconnect arriving before a delayed connect"): LiveKit puts the
 * connection's join time in every participant event, so
 *   - a leave that arrives first creates the closed interval from that join time, and the late
 *     join then finds it and changes nothing;
 *   - a repeated join for a known connection changes nothing;
 *   - LiveKit allows one connection per identity, so a new connection for the same person ends
 *     any older one still open, at the new join time;
 *   - a real leave time replaces a time inferred that way, or one the reconciliation job had to
 *     leave for review. An admin's correction is never overwritten.
 *
 * When the class has already ended and been finalised, its summaries are worked out again in
 * the same transaction, so a late event is reflected at once (or, if the event left someone
 * recorded as still connected, the class goes back to the clean-up job).
 */

export interface AttendanceEventsDeps {
  db: Database;
  logger: AppLogger;
  now?: () => Date;
}

export interface RecordedEvent {
  duplicate: boolean;
  status: ProviderEventStatus | null;
  /** Why an event was ignored, e.g. UNKNOWN_ROOM. */
  reason: string | null;
}

const PROVIDER_EVENT_UNIQUE = 'attendance_events_provider_event_uq';

/** Participant events that end a connection. */
const LEAVE_EVENTS = new Set(['participant_left', 'participant_connection_aborted']);

interface MeetingRef {
  id: string;
  status: string;
  attendanceCalculatedAt: Date | null;
}

interface Outcome {
  status: ProviderEventStatus;
  reason?: string;
  /** True when intervals changed, so summaries may need working out again. */
  changed?: boolean;
}

export class AttendanceEvents {
  private readonly now: () => Date;

  constructor(private readonly deps: AttendanceEventsDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async record(event: WebhookEvent): Promise<RecordedEvent> {
    try {
      return await withTransaction(this.deps, async (tx) => {
        const roomName = event.room?.name ?? '';
        const identity = event.participant?.identity ?? null;
        const meeting = roomName
          ? await tx.meeting.findUnique({
              where: { providerRoomName: roomName },
              select: { id: true, status: true, attendanceCalculatedAt: true },
            })
          : null;
        const userId = await knownUser(tx, userIdFromIdentity(identity));
        const occurredAt = new Date(Number(event.createdAt) * 1000);

        // The receipt first: a concurrent copy of the same event waits here, then fails the
        // unique index and is answered as a duplicate.
        const receipt = await tx.attendanceEvent.create({
          data: {
            providerEventId: event.id,
            eventType: event.event.slice(0, 60),
            meetingId: meeting?.id ?? null,
            userId,
            participantIdentity: identity?.slice(0, 100) ?? null,
            occurredAt,
            receivedAt: this.now(),
          },
          select: { id: true },
        });

        if (meeting) await lockMeetingAttendance(tx, meeting.id);
        const outcome = await this.apply(tx, event, meeting, userId, occurredAt);
        if (outcome.changed && meeting?.status === 'ENDED' && meeting.attendanceCalculatedAt) {
          await this.refreshEnded(tx, meeting.id);
        }

        await tx.attendanceEvent.update({
          where: { id: receipt.id },
          data: {
            status: outcome.status,
            processedAt: this.now(),
            errorCode: outcome.reason ?? null,
          },
        });
        return { duplicate: false, status: outcome.status, reason: outcome.reason ?? null };
      });
    } catch (err) {
      if (isUniqueViolation(err, PROVIDER_EVENT_UNIQUE)) {
        return { duplicate: true, status: null, reason: null };
      }
      throw err;
    }
  }

  /**
   * A late event for a class that was already finalised: work its results out again now, or,
   * if it left someone recorded as still connected, hand the class back to the clean-up job.
   */
  private async refreshEnded(tx: Tx, meetingId: string): Promise<void> {
    const open = await tx.attendanceSession.count({ where: { meetingId, leftAt: null } });
    if (open > 0) {
      await tx.meeting.update({ where: { id: meetingId }, data: { attendanceCalculatedAt: null } });
    } else {
      await recalculateAttendance(tx, meetingId, this.now());
    }
  }

  private async apply(
    tx: Tx,
    event: WebhookEvent,
    meeting: MeetingRef | null,
    userId: string | null,
    occurredAt: Date,
  ): Promise<Outcome> {
    const isJoin = event.event === 'participant_joined';
    const isLeave = LEAVE_EVENTS.has(event.event);
    const isRoomEnd = event.event === 'room_finished';
    if (!isJoin && !isLeave && !isRoomEnd) return { status: 'IGNORED', reason: 'NOT_TRACKED' };
    if (!meeting) return { status: 'IGNORED', reason: 'UNKNOWN_ROOM' };
    if (isRoomEnd) return this.roomFinished(tx, meeting.id, occurredAt);

    const participant = event.participant;
    if (!userId || !participant?.sid) {
      return { status: 'IGNORED', reason: 'UNKNOWN_PARTICIPANT' };
    }
    const connection = {
      meetingId: meeting.id,
      userId,
      sid: participant.sid,
      joinedAt: joinTime(participant, occurredAt),
    };
    return isJoin
      ? this.joined(tx, connection)
      : this.left(tx, connection, participant, occurredAt);
  }

  private async joined(tx: Tx, connection: Connection): Promise<Outcome> {
    const known = await tx.attendanceSession.findUnique({
      where: { providerParticipantSid: connection.sid },
      select: { id: true },
    });
    if (known) return { status: 'IGNORED', reason: 'ALREADY_RECORDED' };

    // A newer connection for the same person means this one had ended by then.
    const newer = await tx.attendanceSession.findFirst({
      where: {
        meetingId: connection.meetingId,
        userId: connection.userId,
        joinedAt: { gt: connection.joinedAt },
      },
      select: { joinedAt: true },
      orderBy: { joinedAt: 'asc' },
    });
    // So does the end of the room, if that was processed first.
    const roomEnd = await tx.attendanceEvent.findFirst({
      where: {
        meetingId: connection.meetingId,
        eventType: 'room_finished',
        status: 'PROCESSED',
        occurredAt: { gte: connection.joinedAt },
      },
      select: { occurredAt: true },
      orderBy: { occurredAt: 'asc' },
    });
    const ends = [newer?.joinedAt, roomEnd?.occurredAt].filter((d): d is Date => Boolean(d));
    const leftAt = ends.length > 0 ? new Date(Math.min(...ends.map((d) => d.getTime()))) : null;

    await this.endOlderConnections(tx, connection);
    await tx.attendanceSession.create({
      data: {
        meetingId: connection.meetingId,
        userId: connection.userId,
        joinedAt: connection.joinedAt,
        leftAt,
        source: 'WEBHOOK',
        providerParticipantSid: connection.sid,
      },
    });
    return { status: 'PROCESSED', changed: true };
  }

  private async left(
    tx: Tx,
    connection: Connection,
    participant: NonNullable<WebhookEvent['participant']>,
    occurredAt: Date,
  ): Promise<Outcome> {
    const leftAt = later(occurredAt, connection.joinedAt);
    const interval = await tx.attendanceSession.findUnique({
      where: { providerParticipantSid: connection.sid },
      select: { id: true, joinedAt: true, leftAt: true, source: true, needsReview: true },
    });

    if (!interval) {
      // The leave arrived before the join (or the join was lost). The event carries the
      // connection's join time, so the whole interval is known.
      if (!hasJoinTime(participant)) {
        return { status: 'IGNORED', reason: 'LEFT_WITHOUT_JOIN_TIME' };
      }
      await this.endOlderConnections(tx, connection);
      await tx.attendanceSession.create({
        data: {
          meetingId: connection.meetingId,
          userId: connection.userId,
          joinedAt: connection.joinedAt,
          leftAt,
          source: 'WEBHOOK',
          providerParticipantSid: connection.sid,
        },
      });
      return { status: 'PROCESSED', changed: true };
    }

    if (interval.source === 'MANUAL_CORRECTION') {
      return { status: 'IGNORED', reason: 'CORRECTED_BY_ADMIN' };
    }
    const real = later(occurredAt, interval.joinedAt);
    const replaceInferred =
      interval.leftAt === null ||
      interval.source === 'RECONCILIATION' ||
      interval.needsReview ||
      real < interval.leftAt;
    if (!replaceInferred) return { status: 'IGNORED', reason: 'ALREADY_RECORDED' };

    await tx.attendanceSession.update({
      where: { id: interval.id },
      data: { leftAt: real, source: 'WEBHOOK', needsReview: false },
    });
    return { status: 'PROCESSED', changed: true };
  }

  /** The room closed: everyone still connected left then. */
  private async roomFinished(tx: Tx, meetingId: string, occurredAt: Date): Promise<Outcome> {
    const open = await tx.attendanceSession.findMany({
      where: { meetingId, leftAt: null, source: { not: 'MANUAL_CORRECTION' } },
      select: { id: true, joinedAt: true },
    });
    for (const interval of open) {
      await tx.attendanceSession.update({
        where: { id: interval.id },
        data: {
          leftAt: later(occurredAt, interval.joinedAt),
          source: 'WEBHOOK',
          needsReview: false,
        },
      });
    }
    return { status: 'PROCESSED', changed: open.length > 0 };
  }

  /**
   * LiveKit allows one connection per identity in a room: a new one replaces the old. Any older
   * connection of this person still open ended when this one started.
   */
  private async endOlderConnections(tx: Tx, connection: Connection): Promise<void> {
    await tx.attendanceSession.updateMany({
      where: {
        meetingId: connection.meetingId,
        userId: connection.userId,
        leftAt: null,
        joinedAt: { lte: connection.joinedAt },
        source: { not: 'MANUAL_CORRECTION' },
        NOT: { providerParticipantSid: connection.sid },
      },
      data: { leftAt: connection.joinedAt },
    });
  }
}

interface Connection {
  meetingId: string;
  userId: string;
  sid: string;
  joinedAt: Date;
}

/** The account id, if it names an account that exists (the receipt's foreign key needs it). */
async function knownUser(tx: Tx, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
  return user?.id ?? null;
}

type Participant = NonNullable<WebhookEvent['participant']>;

function hasJoinTime(participant: Participant): boolean {
  return Number(participant.joinedAtMs) > 0 || Number(participant.joinedAt) > 0;
}

/** When the connection began: LiveKit's join time (ms, else s), else the event time. */
function joinTime(participant: Participant, fallback: Date): Date {
  const ms = Number(participant.joinedAtMs);
  if (ms > 0) return new Date(ms);
  const seconds = Number(participant.joinedAt);
  if (seconds > 0) return new Date(seconds * 1000);
  return fallback;
}

/** `value`, but never before `floor` (a leave can't precede its join). */
function later(value: Date, floor: Date): Date {
  return value.getTime() < floor.getTime() ? floor : value;
}
