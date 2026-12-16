import type { Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction, type Tx } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { hasRole, isAdmin } from '../../middleware/authorize.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../../shared/audit/audit-log.js';
import type { AuthContext } from '../../shared/auth/auth-context.js';
import {
  ConflictError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
} from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { findPage, toSkipTake, type Page, type PageMeta } from '../../shared/http/pagination.js';
import { readPlatformSettings } from '../../shared/settings/platform-settings.js';
import type { MeetingsActor, MeetingsService } from '../meetings/meetings.service.js';
import {
  meetingSelect,
  toMeetingSummary,
  type MeetingRow,
  type MeetingSummaryView,
} from '../meetings/meetings.views.js';
import {
  withoutPhoto,
  type PersonWithPhoto,
  type ProfilePhotoService,
} from '../users/profile-photo.service.js';
import { calculateAttendance, type AttendanceOutcome } from './attendance-calculator.js';
import {
  lockMeetingAttendance,
  readClassAttendance,
  recalculateAttendance,
  type RecordedInterval,
} from './attendance-summaries.js';
import type {
  AddAttendanceBody,
  AttendanceHistoryQuery,
  AttendanceMeetingsQuery,
  CorrectAttendanceBody,
} from './attendance.schemas.js';

/**
 * Reading attendance, and admin corrections (plan.md Phase 11; ATTENDANCE_SYSTEM §5, §8).
 *
 * Who sees what:
 * - A class's attendance: the people who manage the class (admins; instructors actively assigned
 *   to its group).
 * - A student's history: the student themself; admins; and an instructor, but only the classes
 *   of the groups they teach.
 * - Corrections: admins only, after the class has ended, with a reason. The change, who made it
 *   and the before and after go in the audit log, and the result is worked out again in the same
 *   transaction.
 *
 * A finished class is read from its stored summaries. A live one (and one still being worked
 * out) is calculated on the spot from the intervals so far, always with a PENDING result.
 */

export interface AttendanceServiceDeps {
  db: Database;
  logger: AppLogger;
  meetings: MeetingsService;
  timeZone: string;
  /** Adds photo links for the people on it. Absent without file storage. */
  photos?: Pick<ProfilePhotoService, 'attach'>;
  now?: () => Date;
}

export type AttendanceState = 'NOT_STARTED' | 'LIVE' | 'CALCULATING' | 'READY';

export interface AttendanceTotals {
  students: number;
  present: number;
  absent: number;
  pending: number;
  needsReview: number;
}

interface PersonRef {
  id: string;
  name: string | null;
}

export interface StudentAttendanceView {
  user: PersonWithPhoto;
  result: AttendanceOutcome;
  percentage: number;
  attendedSeconds: number;
  needsReview: boolean;
  inClassNow: boolean;
  firstJoinedAt: Date | null;
  lastLeftAt: Date | null;
  connections: number;
}

interface ClassFigures {
  meeting: MeetingSummaryView;
  state: AttendanceState;
  thresholdPercent: number | null;
  meetingSeconds: number;
}

export interface MeetingAttendanceView extends ClassFigures {
  totals: AttendanceTotals;
  students: StudentAttendanceView[];
}

export interface PersonAttendanceView extends ClassFigures {
  student: StudentAttendanceView;
  intervals: {
    id: string;
    joinedAt: Date;
    leftAt: Date | null;
    needsReview: boolean;
    correction: { reason: string; by: PersonRef | null; at: Date } | null;
  }[];
  canCorrect: boolean;
}

export interface AttendanceHistoryView {
  student: PersonWithPhoto;
  totals: { classes: number; present: number; absent: number; pending: number };
  records: {
    meeting: MeetingSummaryView;
    result: AttendanceOutcome;
    percentage: number;
    attendedSeconds: number;
    meetingSeconds: number;
    thresholdPercent: number | null;
    needsReview: boolean;
  }[];
}

const attendanceMeetingSelect = { ...meetingSelect, attendanceCalculatedAt: true } as const;
type AttendanceMeetingRow = MeetingRow & { attendanceCalculatedAt: Date | null };

export class AttendanceService {
  private readonly now: () => Date;

  constructor(private readonly deps: AttendanceServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  // Classes ---------------------------------------------------------------------------------

  /** Live and finished classes the caller manages, newest first, with their totals. */
  async listMeetings(
    auth: AuthContext,
    query: AttendanceMeetingsQuery,
  ): Promise<
    Page<{ meeting: MeetingSummaryView; state: AttendanceState; totals: AttendanceTotals }>
  > {
    const conditions: Prisma.MeetingWhereInput[] = [
      managedMeetingsWhere(auth),
      { status: { in: ['LIVE', 'ENDED'] }, startedAt: { not: null } },
    ];
    if (query.groupId) conditions.push({ groupId: query.groupId });
    if (query.q) conditions.push({ title: { contains: query.q, mode: 'insensitive' } });
    if (query.needsReview === 'true') {
      conditions.push({ summaries: { some: { needsReview: true } } });
    } else if (query.needsReview === 'false') {
      conditions.push({ summaries: { none: { needsReview: true } } });
    }
    return findPage(query, { AND: conditions } satisfies Prisma.MeetingWhereInput, {
      count: (where) => this.deps.db.meeting.count({ where }),
      find: async (where, skip, take) => {
        const rows = await this.deps.db.meeting.findMany({
          where,
          select: attendanceMeetingSelect,
          orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
          skip,
          take,
        });
        const totals = await this.storedTotals(rows.map((row) => row.id));
        return rows.map((row) => ({
          meeting: toMeetingSummary(row, this.deps.timeZone),
          state: stateOf(row),
          totals: totals.get(row.id) ?? emptyTotals(),
        }));
      },
    });
  }

  /** Everyone's attendance for one class. */
  async forMeeting(auth: AuthContext, meetingId: string): Promise<MeetingAttendanceView> {
    await this.deps.meetings.requireManaged(auth, meetingId);
    const { figures, students } = await this.load(await this.meeting(meetingId));
    await this.deps.photos?.attach(students.map((entry) => entry.user));
    return { ...figures, totals: totalsOf(students), students };
  }

  /** One student's attendance for one class, with each time they joined and left. */
  async forPerson(
    auth: AuthContext,
    meetingId: string,
    userId: string,
  ): Promise<PersonAttendanceView> {
    await this.deps.meetings.requireManaged(auth, meetingId);
    const row = await this.meeting(meetingId);
    const { figures, students } = await this.load(row);
    const student = students.find((entry) => entry.user.id === userId);
    if (!student) throw new NotFoundError('That person isn’t on this class’s attendance.');
    await this.deps.photos?.attach([student.user]);
    const intervals = await this.deps.db.attendanceSession.findMany({
      where: { meetingId, userId },
      select: {
        id: true,
        joinedAt: true,
        leftAt: true,
        needsReview: true,
        correctionReason: true,
        correctedBy: { select: { id: true, name: true } },
        updatedAt: true,
      },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    });
    return {
      ...figures,
      student,
      intervals: intervals.map(({ correctionReason, correctedBy, updatedAt, ...interval }) => ({
        ...interval,
        correction:
          correctionReason === null
            ? null
            : { reason: correctionReason, by: correctedBy, at: updatedAt },
      })),
      canCorrect: isAdmin(auth) && row.status === 'ENDED' && row.startedAt !== null,
    };
  }

  // Students --------------------------------------------------------------------------------

  /** The caller's own results, newest class first. */
  mine(
    auth: AuthContext,
    query: AttendanceHistoryQuery,
  ): Promise<{ history: AttendanceHistoryView; meta: PageMeta }> {
    return this.history(auth.userId, {}, query);
  }

  /** A student's results, limited to the classes the caller manages. */
  async forStudent(
    auth: AuthContext,
    userId: string,
    query: AttendanceHistoryQuery,
  ): Promise<{ history: AttendanceHistoryView; meta: PageMeta }> {
    const managed = managedMeetingsWhere(auth);
    if (!isAdmin(auth)) {
      // An instructor may look up only someone who is, or was, in one of their groups' classes.
      const known = await this.deps.db.user.findFirst({
        where: {
          id: userId,
          OR: [
            { enrollments: { some: { status: 'ACTIVE', group: taughtGroupWhere(auth) } } },
            { attendanceSummaries: { some: { meeting: managed } } },
          ],
        },
        select: { id: true },
      });
      if (!known) throw new NotFoundError('No student with this id.');
    }
    return this.history(userId, managed, query);
  }

  private async history(
    userId: string,
    meeting: Prisma.MeetingWhereInput,
    query: AttendanceHistoryQuery,
  ): Promise<{ history: AttendanceHistoryView; meta: PageMeta }> {
    const { db } = this.deps;
    const found = await db.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true },
    });
    if (!found) throw new NotFoundError('No student with this id.');
    const student = withoutPhoto(found);
    await this.deps.photos?.attach([student]);
    const where: Prisma.AttendanceSummaryWhereInput = { userId, meeting };
    const [groups, rows] = await Promise.all([
      db.attendanceSummary.groupBy({ by: ['result'], where, _count: { _all: true } }),
      db.attendanceSummary.findMany({
        where,
        select: {
          result: true,
          percentage: true,
          attendedSeconds: true,
          meetingSeconds: true,
          thresholdPercent: true,
          needsReview: true,
          meeting: { select: meetingSelect },
        },
        orderBy: [{ meeting: { startsAt: 'desc' } }, { id: 'desc' }],
        ...toSkipTake(query),
      }),
    ]);
    const count = (result: AttendanceOutcome) =>
      groups.find((group) => group.result === result)?._count._all ?? 0;
    const results = {
      present: count('PRESENT'),
      absent: count('ABSENT'),
      pending: count('PENDING'),
    };
    const classes = results.present + results.absent + results.pending;
    return {
      history: {
        student,
        totals: { classes, ...results },
        records: rows.map((row) => ({
          ...row,
          meeting: toMeetingSummary(row.meeting, this.deps.timeZone),
          percentage: row.percentage.toNumber(),
          thresholdPercent: row.thresholdPercent?.toNumber() ?? null,
        })),
      },
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total: classes,
        totalPages: Math.ceil(classes / query.pageSize),
      },
    };
  }

  // Corrections (admins) ----------------------------------------------------------------------

  /** Changes one recorded time. */
  async correct(
    auth: AuthContext,
    attendanceId: string,
    input: CorrectAttendanceBody,
    actor: MeetingsActor,
  ): Promise<PersonAttendanceView> {
    const found = await this.deps.db.attendanceSession.findUnique({
      where: { id: attendanceId },
      select: { meetingId: true, userId: true },
    });
    if (!found) throw new NotFoundError('No attendance record with this id.');
    const { meetingId, userId } = found;

    await withTransaction(this.deps, async (tx) => {
      const window = await lockEnded(tx, meetingId);
      const times = clampToClass(input, window);
      await assertNoOverlap(tx, { meetingId, userId, ...times, exceptId: attendanceId });
      const before = await tx.attendanceSession.findUniqueOrThrow({
        where: { id: attendanceId },
        select: { joinedAt: true, leftAt: true, needsReview: true, source: true },
      });
      const resultBefore = await summaryOf(tx, meetingId, userId);
      await tx.attendanceSession.update({
        where: { id: attendanceId },
        data: {
          ...times,
          needsReview: false,
          source: 'MANUAL_CORRECTION',
          correctionReason: input.reason,
          correctedById: actor.userId,
        },
      });
      await this.finish(tx, actor, {
        attendanceId,
        meetingId,
        userId,
        reason: input.reason,
        before: { ...before, ...resultBefore },
        after: { ...times, needsReview: false, source: 'MANUAL_CORRECTION' },
      });
    });
    return this.forPerson(auth, meetingId, userId);
  }

  /** Adds a time that wasn't recorded, for a student on this class's attendance. */
  async add(
    auth: AuthContext,
    input: AddAttendanceBody,
    actor: MeetingsActor,
  ): Promise<PersonAttendanceView> {
    const { meetingId, userId } = input;
    const row = await this.meeting(meetingId);
    await withTransaction(this.deps, async (tx) => {
      const window = await lockEnded(tx, meetingId);
      const { people } = await readClassAttendance(tx, row, window);
      if (!people.has(userId)) {
        throw new UnprocessableError('That person isn’t on this class’s attendance.');
      }
      const times = clampToClass(input, window);
      await assertNoOverlap(tx, { meetingId, userId, ...times });
      const resultBefore = await summaryOf(tx, meetingId, userId);
      const created = await tx.attendanceSession.create({
        data: {
          meetingId,
          userId,
          ...times,
          source: 'MANUAL_CORRECTION',
          correctionReason: input.reason,
          correctedById: actor.userId,
        },
        select: { id: true },
      });
      await this.finish(tx, actor, {
        attendanceId: created.id,
        meetingId,
        userId,
        reason: input.reason,
        before: resultBefore,
        after: { ...times, needsReview: false, source: 'MANUAL_CORRECTION' },
      });
    });
    return this.forPerson(auth, meetingId, userId);
  }

  /** Works the class's results out again and records the correction, before and after. */
  private async finish(
    tx: Tx,
    actor: MeetingsActor,
    change: {
      attendanceId: string;
      meetingId: string;
      userId: string;
      reason: string;
      before: object;
      after: object;
    },
  ): Promise<void> {
    const { attendanceId, meetingId, userId, reason } = change;
    const open = await tx.attendanceSession.count({ where: { meetingId, leftAt: null } });
    // With someone still recorded as connected the class only just ended: the clean-up job
    // closes them and then works out every result, this correction included.
    if (open === 0) await recalculateAttendance(tx, meetingId, this.now());
    await writeAuditLog(tx, {
      actor: { userId: actor.userId },
      action: AuditAction.ATTENDANCE_CORRECTED,
      target: { type: AuditTarget.ATTENDANCE_SESSION, id: attendanceId },
      before: change.before,
      after: { ...change.after, ...(await summaryOf(tx, meetingId, userId)) },
      metadata: { meetingId, userId, reason },
      ...(actor.requestId ? { requestId: actor.requestId } : {}),
    });
  }

  // Helpers ---------------------------------------------------------------------------------

  private async meeting(meetingId: string): Promise<AttendanceMeetingRow> {
    const row = await this.deps.db.meeting.findUnique({
      where: { id: meetingId },
      select: attendanceMeetingSelect,
    });
    if (!row) throw new NotFoundError('No class with this id.');
    return row;
  }

  private async load(
    row: AttendanceMeetingRow,
  ): Promise<{ figures: ClassFigures; students: StudentAttendanceView[] }> {
    const { db } = this.deps;
    const threshold = (await readPlatformSettings(db)).values.attendanceThresholdPercent;
    const state = stateOf(row);
    const figures: ClassFigures = {
      meeting: toMeetingSummary(row, this.deps.timeZone),
      state,
      thresholdPercent: threshold,
      meetingSeconds: 0,
    };
    if (!row.startedAt) return { figures, students: [] };

    const window = { startedAt: row.startedAt, endedAt: row.endedAt ?? this.now() };
    figures.meetingSeconds = Math.max(
      0,
      Math.floor((window.endedAt.getTime() - window.startedAt.getTime()) / 1000),
    );
    const { people, intervals } = await readClassAttendance(db, row, window);

    if (state === 'READY') {
      const summaries = await db.attendanceSummary.findMany({
        where: { meetingId: row.id },
        include: { user: { select: { id: true, name: true } } },
      });
      // Every summary of a class is worked out together, so they share one minimum.
      if (summaries[0]) {
        figures.thresholdPercent = summaries[0].thresholdPercent?.toNumber() ?? null;
      }
      const students = summaries.map((summary) => ({
        user: withoutPhoto(summary.user),
        result: summary.result,
        percentage: summary.percentage.toNumber(),
        attendedSeconds: summary.attendedSeconds,
        needsReview: summary.needsReview,
        ...visits(intervals.get(summary.userId) ?? [], false),
      }));
      return { figures, students: students.sort(byName) };
    }

    const users = await db.user.findMany({
      where: { id: { in: [...people] } },
      select: { id: true, name: true },
    });
    const students = users.map((user) => {
      const recorded = intervals.get(user.id) ?? [];
      const soFar = calculateAttendance(
        recorded.map((interval) => ({ ...interval, leftAt: interval.leftAt ?? window.endedAt })),
        window,
        null,
      );
      return {
        user: withoutPhoto(user),
        result: soFar.result,
        percentage: soFar.percentage,
        attendedSeconds: soFar.attendedSeconds,
        needsReview: soFar.needsReview,
        ...visits(recorded, state === 'LIVE'),
      };
    });
    return { figures, students: students.sort(byName) };
  }

  private async storedTotals(meetingIds: string[]): Promise<Map<string, AttendanceTotals>> {
    const groups = await this.deps.db.attendanceSummary.groupBy({
      by: ['meetingId', 'result', 'needsReview'],
      where: { meetingId: { in: meetingIds } },
      _count: { _all: true },
    });
    const byMeeting = new Map<string, AttendanceTotals>();
    for (const group of groups) {
      const totals = byMeeting.get(group.meetingId) ?? emptyTotals();
      const count = group._count._all;
      totals.students += count;
      totals[RESULT_KEYS[group.result]] += count;
      if (group.needsReview) totals.needsReview += count;
      byMeeting.set(group.meetingId, totals);
    }
    return byMeeting;
  }
}

function taughtGroupWhere(auth: AuthContext): Prisma.GroupWhereInput {
  return {
    status: 'ACTIVE',
    assignments: { some: { instructorId: auth.userId, status: 'ACTIVE' } },
  };
}

/** Classes whose attendance the caller may read: the same people as `canManageMeeting`. */
function managedMeetingsWhere(auth: AuthContext): Prisma.MeetingWhereInput {
  if (isAdmin(auth)) return {};
  if (!hasRole(auth, 'INSTRUCTOR')) return { id: { in: [] } };
  return { group: taughtGroupWhere(auth) };
}

const RESULT_KEYS = { PRESENT: 'present', ABSENT: 'absent', PENDING: 'pending' } as const;

function emptyTotals(): AttendanceTotals {
  return { students: 0, present: 0, absent: 0, pending: 0, needsReview: 0 };
}

function totalsOf(students: readonly StudentAttendanceView[]): AttendanceTotals {
  const totals = emptyTotals();
  for (const student of students) {
    totals.students++;
    totals[RESULT_KEYS[student.result]]++;
    if (student.needsReview) totals.needsReview++;
  }
  return totals;
}

function stateOf(row: AttendanceMeetingRow): AttendanceState {
  if (!row.startedAt) return 'NOT_STARTED';
  if (row.status === 'LIVE') return 'LIVE';
  return row.attendanceCalculatedAt ? 'READY' : 'CALCULATING';
}

/** When someone came and went. `live`: an open interval means they're in the class now. */
function visits(intervals: readonly RecordedInterval[], live: boolean) {
  const inClassNow = live && intervals.some((interval) => interval.leftAt === null);
  const left = intervals.flatMap((interval) => (interval.leftAt ? [interval.leftAt] : []));
  return {
    inClassNow,
    firstJoinedAt: intervals[0]?.joinedAt ?? null,
    lastLeftAt:
      inClassNow || left.length === 0 ? null : new Date(Math.max(...left.map((d) => d.getTime()))),
    connections: intervals.length,
  };
}

function byName(a: StudentAttendanceView, b: StudentAttendanceView): number {
  return (a.user.name ?? '').localeCompare(b.user.name ?? '') || a.user.id.localeCompare(b.user.id);
}

/** Takes the class's attendance lock; corrections need a class that has run and ended. */
async function lockEnded(tx: Tx, meetingId: string): Promise<{ startedAt: Date; endedAt: Date }> {
  await lockMeetingAttendance(tx, meetingId);
  const meeting = await tx.meeting.findUniqueOrThrow({
    where: { id: meetingId },
    select: { status: true, startedAt: true, endedAt: true },
  });
  if (meeting.status !== 'ENDED' || !meeting.startedAt || !meeting.endedAt) {
    throw new UnprocessableError(
      'Attendance can be corrected once the class has ended.',
      ErrorCode.INVALID_STATE_TRANSITION,
      { from: meeting.status, to: meeting.status },
    );
  }
  return { startedAt: meeting.startedAt, endedAt: meeting.endedAt };
}

/**
 * The corrected time, cut to when the class was live. An admin picks whole minutes, so "18:00"
 * for a class that started at 18:00:20 is the start. A time that misses the class is a mistake.
 */
function clampToClass(
  input: { joinedAt: string; leftAt: string },
  window: { startedAt: Date; endedAt: Date },
): { joinedAt: Date; leftAt: Date } {
  const from = window.startedAt.getTime();
  const to = window.endedAt.getTime();
  const joined = Date.parse(input.joinedAt);
  const left = Date.parse(input.leftAt);
  const MINUTE = 60_000;
  if (left < from - MINUTE || joined > to + MINUTE) {
    const message = 'Choose a time while the class was live.';
    throw new ValidationError([{ path: 'joinedAt', code: 'custom', message }], message);
  }
  const clamp = (ms: number) => new Date(Math.min(to, Math.max(from, ms)));
  return { joinedAt: clamp(joined), leftAt: clamp(left) };
}

/** Two counted times for one person can't overlap: the admin should change the other one. */
async function assertNoOverlap(
  tx: Tx,
  time: { meetingId: string; userId: string; joinedAt: Date; leftAt: Date; exceptId?: string },
): Promise<void> {
  const other = await tx.attendanceSession.findFirst({
    where: {
      meetingId: time.meetingId,
      userId: time.userId,
      joinedAt: { lt: time.leftAt },
      leftAt: { gt: time.joinedAt },
      ...(time.exceptId ? { id: { not: time.exceptId } } : {}),
    },
    select: { id: true },
  });
  if (other) {
    throw new ConflictError('They already have a recorded time then. Change that one instead.');
  }
}

async function summaryOf(tx: Tx, meetingId: string, userId: string): Promise<object> {
  const summary = await tx.attendanceSummary.findUnique({
    where: { meetingId_userId: { meetingId, userId } },
    select: { result: true, percentage: true },
  });
  return summary ? { result: summary.result, percentage: summary.percentage.toNumber() } : {};
}
