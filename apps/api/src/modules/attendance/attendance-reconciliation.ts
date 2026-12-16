import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction, type Tx } from '../../infrastructure/database/transaction.js';
import type { RoomStateProvider } from '../../infrastructure/livekit/livekit.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import type { RoomGuard } from '../meetings/room-guard.js';
import { lockMeetingAttendance, recalculateAttendance } from './attendance-summaries.js';

/**
 * The attendance clean-up job (ATTENDANCE_SYSTEM §7, plan.md Phase 11). Runs on the worker every
 * few minutes. It looks after the people who dropped out without LiveKit telling us they left,
 * and finalises classes once they've ended.
 *
 * The rule for an interval with no leave time (documented in docs/ATTENDANCE_SYSTEM.md §7):
 *
 *   - LiveKit says the connection is still in the room and the class has ended → it was there
 *     when the class ended, so it closes at the class's end time (source RECONCILIATION).
 *   - LiveKit says the connection is gone (or the room is) → it ended at a time we don't know.
 *     No time is invented: it closes with no time counted (left = joined), is marked for
 *     review, and the student's result stays "pending" until an admin corrects it. If LiveKit's
 *     own "left" event turns up later, it replaces this with the real time.
 *   - LiveKit can't be reached → nothing is decided; the job tries again next run. Once a class
 *     has been over for `giveUpAfterMinutes`, it's finalised anyway with those intervals marked
 *     for review, so a LiveKit outage can't hold results forever.
 *
 * A class is finalised `settleMinutes` after it ends, giving LiveKit's last events time to
 * arrive. Running it twice changes nothing.
 */

export const AttendanceJob = {
  /** Closes drop-outs LiveKit didn't report and finalises ended classes. Every 2 minutes. */
  RECONCILE: 'attendance.reconcile',
} as const;

export interface ReconcileDeps {
  db: Database;
  logger: AppLogger;
  now: () => Date;
  /** Absent when LiveKit isn't configured: every open interval then has no evidence. */
  rooms?: RoomStateProvider;
  /** Takes out people who lost access while LiveKit couldn't be told (room-guard.ts). */
  guard?: Pick<RoomGuard, 'sweep'>;
  settleMinutes?: number;
  giveUpAfterMinutes?: number;
  /** Most classes handled per run. */
  batchSize?: number;
}

export interface ReconcileReport {
  checked: number;
  finalised: number;
  closedAtEnd: number;
  markedForReview: number;
  deferred: number;
}

const DEFAULT_SETTLE_MINUTES = 2;
const DEFAULT_GIVE_UP_MINUTES = 60;
const DEFAULT_BATCH = 50;

export async function reconcileAttendance(deps: ReconcileDeps): Promise<ReconcileReport> {
  const now = deps.now();
  const settle = (deps.settleMinutes ?? DEFAULT_SETTLE_MINUTES) * 60_000;
  const giveUp = (deps.giveUpAfterMinutes ?? DEFAULT_GIVE_UP_MINUTES) * 60_000;

  // Classes to look at: ended and not yet finalised, or live with someone recorded as still
  // connected (a drop-out LiveKit didn't report).
  const meetings = await deps.db.meeting.findMany({
    where: {
      OR: [
        {
          status: 'ENDED',
          attendanceCalculatedAt: null,
          endedAt: { lte: new Date(now.getTime() - settle) },
        },
        { status: 'LIVE', attendance: { some: { leftAt: null } } },
      ],
    },
    select: { id: true, status: true, endedAt: true, providerRoomName: true },
    orderBy: { endedAt: 'asc' },
    take: deps.batchSize ?? DEFAULT_BATCH,
  });

  const report: ReconcileReport = {
    checked: meetings.length,
    finalised: 0,
    closedAtEnd: 0,
    markedForReview: 0,
    deferred: 0,
  };

  for (const meeting of meetings) {
    try {
      await reconcileMeeting(deps, meeting, now, giveUp, report);
      if (meeting.status === 'LIVE') await deps.guard?.sweep(meeting.id);
    } catch (err) {
      // One bad class must not stop the rest; it's tried again next run.
      deps.logger.error({ err, meetingId: meeting.id }, 'Attendance reconciliation failed');
    }
  }

  if (report.checked > 0) deps.logger.info(report, 'Attendance reconciled');
  return report;
}

interface MeetingToReconcile {
  id: string;
  status: string;
  endedAt: Date | null;
  providerRoomName: string | null;
}

/** null: LiveKit couldn't be asked, so there is no evidence either way. */
type Evidence = Set<string> | 'room_gone' | null;

async function reconcileMeeting(
  deps: ReconcileDeps,
  meeting: MeetingToReconcile,
  now: Date,
  giveUpMs: number,
  report: ReconcileReport,
): Promise<void> {
  const ended = meeting.status === 'ENDED';
  // Read before asking LiveKit: someone who joins after its answer isn't in it, and must not be
  // taken for a drop-out. They are looked at on the next run.
  const openIds = (
    await deps.db.attendanceSession.findMany({
      where: { meetingId: meeting.id, leftAt: null },
      select: { id: true },
    })
  ).map((interval) => interval.id);
  const open = openIds.length;

  // Ask LiveKit outside the transaction: a slow network call must not hold a database lock.
  let evidence: Evidence = null;
  if (open > 0 && deps.rooms && meeting.providerRoomName) {
    try {
      const participants = await deps.rooms.participants(meeting.providerRoomName);
      evidence = participants === null ? 'room_gone' : new Set(participants.map((p) => p.sid));
    } catch (err) {
      deps.logger.warn(
        { err, meetingId: meeting.id },
        'LiveKit room state unavailable; attendance reconciliation deferred',
      );
    }
  } else if (open > 0 && !deps.rooms) {
    // No LiveKit at all: nothing can vouch for these intervals.
    evidence = 'room_gone';
  }

  const overdue =
    ended && meeting.endedAt !== null && now.getTime() - meeting.endedAt.getTime() >= giveUpMs;
  if (open > 0 && evidence === null && !overdue) {
    report.deferred++;
    return;
  }
  // A live class only needs looking at when LiveKit has answered.
  if (!ended && evidence === null) return;

  // Set inside the transaction below (TypeScript can't see assignments in the callback).
  let roomToClose = null as string | null;
  await withTransaction(deps, async (tx) => {
    await lockMeetingAttendance(tx, meeting.id);
    const fresh = await tx.meeting.findUnique({
      where: { id: meeting.id },
      select: { status: true, endedAt: true, attendanceCalculatedAt: true },
    });
    if (!fresh) return;
    const nowEnded = fresh.status === 'ENDED';

    const stillOpen = await tx.attendanceSession.findMany({
      where: {
        id: { in: openIds },
        meetingId: meeting.id,
        leftAt: null,
        source: { not: 'MANUAL_CORRECTION' },
      },
      select: { id: true, joinedAt: true, providerParticipantSid: true },
    });
    for (const interval of stillOpen) {
      const connected =
        evidence instanceof Set &&
        interval.providerParticipantSid !== null &&
        evidence.has(interval.providerParticipantSid);
      if (connected) {
        // Still in the room: fine while the class is live; at the end once it's over.
        if (!nowEnded || !fresh.endedAt) continue;
        await closeInterval(tx, interval.id, laterOf(fresh.endedAt, interval.joinedAt), false);
        report.closedAtEnd++;
      } else if (evidence !== null || (nowEnded && overdue)) {
        // Gone, but we don't know when: count nothing, flag it.
        await closeInterval(tx, interval.id, interval.joinedAt, true);
        report.markedForReview++;
      }
    }

    if (nowEnded && evidence instanceof Set && evidence.size > 0 && meeting.providerRoomName) {
      // The class is over but its room is still open (closing it at the end failed): close it
      // after this transaction, so nobody stays connected to a finished class.
      roomToClose = meeting.providerRoomName;
    }

    if (nowEnded && !fresh.attendanceCalculatedAt) {
      const calculated = await recalculateAttendance(tx, meeting.id, deps.now());
      if (!calculated) {
        // Ended without ever going live: nothing to work out, but don't look at it again.
        await tx.meeting.update({
          where: { id: meeting.id },
          data: { attendanceCalculatedAt: deps.now() },
        });
      }
      report.finalised++;
    }
  });

  if (roomToClose && deps.rooms?.close) {
    await deps.rooms.close(roomToClose).catch((err: unknown) => {
      deps.logger.warn({ err, meetingId: meeting.id }, 'Could not close the LiveKit room');
    });
  }
}

async function closeInterval(tx: Tx, id: string, leftAt: Date, needsReview: boolean) {
  await tx.attendanceSession.update({
    where: { id },
    data: { leftAt, needsReview, source: 'RECONCILIATION' },
  });
}

function laterOf(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b;
}
