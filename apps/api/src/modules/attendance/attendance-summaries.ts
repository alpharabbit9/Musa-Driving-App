import { Prisma } from '../../generated/prisma/client.js';
import type { DbClient, Tx } from '../../infrastructure/database/transaction.js';
import { readPlatformSettings } from '../../shared/settings/platform-settings.js';
import {
  calculateAttendance,
  type AttendanceWindow,
  type Interval,
} from './attendance-calculator.js';

/**
 * Serialises attendance changes for one class: webhook events, reconciliation and
 * recalculation. Held until the transaction ends.
 */
export async function lockMeetingAttendance(tx: Tx, meetingId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`attendance:${meetingId}`}, 0))`;
}

export interface RecordedInterval extends Interval {
  id: string;
}

export interface ClassAttendance {
  /** Everyone whose attendance counts for this class. */
  people: Set<string>;
  /** Everyone's recorded intervals, oldest first, by account. */
  intervals: Map<string, RecordedInterval[]>;
}

/**
 * Whose attendance counts for a class, and the recorded intervals. `window` is the class's live
 * time (until now, while it is still live). See `recalculateAttendance` for who counts.
 */
export async function readClassAttendance(
  db: DbClient,
  meeting: { id: string; groupId: string; hostId: string },
  window: AttendanceWindow,
): Promise<ClassAttendance> {
  const [enrolled, rows] = await Promise.all([
    db.enrollment.findMany({
      where: {
        groupId: meeting.groupId,
        enrolledAt: { lte: window.endedAt },
        OR: [{ removedAt: null }, { removedAt: { gte: window.startedAt } }],
      },
      select: { studentId: true },
    }),
    db.attendanceSession.findMany({
      where: { meetingId: meeting.id },
      select: {
        id: true,
        userId: true,
        joinedAt: true,
        leftAt: true,
        needsReview: true,
        user: { select: { roles: { select: { role: { select: { name: true } } } } } },
      },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    }),
  ]);

  const people = new Set(enrolled.map((row) => row.studentId));
  const intervals = new Map<string, RecordedInterval[]>();
  for (const { userId, user, ...interval } of rows) {
    const roles = user.roles.map((entry) => entry.role.name);
    if (roles.length === 1 && roles[0] === 'STUDENT') people.add(userId);
    const list = intervals.get(userId) ?? [];
    list.push(interval);
    intervals.set(userId, list);
  }
  people.delete(meeting.hostId);
  return { people, intervals };
}

/**
 * Works out every student's attendance summary for one ended class (plan.md Phase 11, A4) and
 * stamps `meetings.attendance_calculated_at`. Safe to repeat: summaries are upserted.
 *
 * Who gets a summary:
 * - every student enrolled in the class's group at any point while it ran, so someone who
 *   never joined is recorded as absent (0%), and someone removed from the group later keeps
 *   their record;
 * - anyone else who joined and holds only the student role (for example given access to this
 *   one class).
 * The host is never included, and neither are instructors and admins who joined without being
 * enrolled (A4: "Instructors and admins are excluded from student attendance").
 *
 * An interval still open (no leave time known) counts as needing review: its time isn't
 * counted, and the result stays PENDING until it is closed or corrected.
 */
export async function recalculateAttendance(
  tx: Tx,
  meetingId: string,
  now: Date,
): Promise<boolean> {
  const meeting = await tx.meeting.findUnique({
    where: { id: meetingId },
    select: { status: true, startedAt: true, endedAt: true, hostId: true, groupId: true },
  });
  if (meeting?.status !== 'ENDED' || !meeting.startedAt || !meeting.endedAt) return false;
  const window = { startedAt: meeting.startedAt, endedAt: meeting.endedAt };

  const [{ people, intervals }, settings] = await Promise.all([
    readClassAttendance(tx, { id: meetingId, ...meeting }, window),
    readPlatformSettings(tx),
  ]);

  const threshold = settings.values.attendanceThresholdPercent;
  for (const userId of people) {
    const evidence = (intervals.get(userId) ?? []).map((interval) => ({
      ...interval,
      needsReview: interval.needsReview || interval.leftAt === null,
    }));
    const result = calculateAttendance(evidence, window, threshold);
    const data = {
      attendedSeconds: result.attendedSeconds,
      meetingSeconds: result.meetingSeconds,
      percentage: new Prisma.Decimal(result.percentage.toFixed(2)),
      thresholdPercent:
        result.thresholdPercent === null ? null : new Prisma.Decimal(result.thresholdPercent),
      result: result.result,
      needsReview: result.needsReview,
      calculatedAt: now,
    };
    await tx.attendanceSummary.upsert({
      where: { meetingId_userId: { meetingId, userId } },
      create: { meetingId, userId, ...data },
      update: data,
    });
  }
  // Someone who no longer qualifies (for example an interval moved to another account by a
  // correction) loses a summary they shouldn't have.
  await tx.attendanceSummary.deleteMany({ where: { meetingId, userId: { notIn: [...people] } } });
  await tx.meeting.update({ where: { id: meetingId }, data: { attendanceCalculatedAt: now } });
  return true;
}
