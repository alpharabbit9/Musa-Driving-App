import type { MeetingStatus, Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  isUniqueViolation,
  withTransaction,
  type Tx,
} from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { OutboxEventType, type OutboxWriter } from '../../infrastructure/outbox/outbox.js';
import type { RateLimiter } from '../../infrastructure/rate-limit/rate-limiter.js';
import { assertAllowed, hasRole, isAdmin } from '../../middleware/authorize.js';
import {
  AuditAction,
  AuditTarget,
  changedFields,
  writeAuditLog,
} from '../../shared/audit/audit-log.js';
import type { AuthContext } from '../../shared/auth/auth-context.js';
import { PrismaScopeLookup, type ScopeLookup } from '../../shared/auth/scope-lookup.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
} from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { findPage, type Page } from '../../shared/http/pagination.js';
import {
  SecurityEventType,
  type SecurityEventWriter,
} from '../../shared/security/security-events.js';
import { readMeetingSettings } from '../../shared/settings/platform-settings.js';
import {
  fromLocalDateTime,
  NonexistentLocalTimeError,
  toLocalDateTime,
} from '../../shared/time/zoned-time.js';
import {
  formatJoinCode,
  generateJoinCode,
  normalizeJoinCode,
  type JoinCodeHasher,
} from './join-code.js';
import type { MeetingScheduler } from './meeting-lifecycle.js';
import {
  canCreateMeetingForGroup,
  canManageMeeting,
  visibleMeetingsWhere,
} from './meetings.policy.js';
import {
  MEETING_LIMITS,
  type CreateMeetingBody,
  type JoinDenialReason,
  type MeetingsQuery,
  type UpdateMeetingBody,
} from './meetings.schemas.js';
import {
  meetingSelect,
  toMeetingDetail,
  toMeetingSummary,
  type JoinCodeStatusView,
  type MeetingDetailView,
  type MeetingRow,
  type MeetingSummaryView,
} from './meetings.views.js';

/**
 * Meetings, scheduling, join codes and join eligibility (plan.md Phase 6; no video yet).
 *
 * Scope (meetings.policy.ts): a meeting belongs to one group. Admins manage every meeting; an
 * instructor manages the meetings of the groups they are actively assigned to; students see the
 * meetings of the active groups they are enrolled in. A meeting outside the caller's scope
 * answers 404.
 *
 * States: SCHEDULED → LIVE → ENDED, and SCHEDULED → CANCELLED. Instant meetings are created
 * LIVE. Anything else is 422 INVALID_STATE_TRANSITION with `details.from` / `details.to`.
 *
 * Join codes (ADR-007, proposed defaults until the product owner confirms A2): one active code
 * per meeting, made with the meeting and shown once. The meeting's managers can rotate it;
 * only admins can revoke it. Only its HMAC is stored.
 */

export interface MeetingsActor {
  userId: string;
  requestId?: string;
}

export interface JoinContext {
  ip: string;
  requestId?: string;
}

export interface MeetingsDeps {
  db: Database;
  logger: AppLogger;
  outbox: OutboxWriter;
  scheduler: MeetingScheduler;
  limiter: RateLimiter;
  securityEvents: Pick<SecurityEventWriter, 'record'>;
  hasher: JoinCodeHasher;
  settings: { timeZone: string; autoEndGraceMinutes: number };
  scope?: ScopeLookup;
  now?: () => Date;
}

export interface IssuedJoinCode {
  code: string;
  createdAt: Date;
}

export interface JoinEligibility {
  eligible: boolean;
  reason: JoinDenialReason | null;
  message: string;
  role: 'HOST' | 'STUDENT' | null;
  opensAt: Date | null;
  meeting: {
    id: string;
    title: string;
    status: MeetingStatus;
    startsAt: Date;
    endsAt: Date;
    startsAtLocal: string;
  };
  capabilities: { mic: boolean; camera: boolean; screenShare: boolean } | null;
}

/** Students can enter from this long before the start (Phase 10 puts them in the room). */
export const JOIN_OPENS_MINUTES_BEFORE = 15;
/** Hosts can start a class from this long before its scheduled start. */
export const START_OPENS_MINUTES_BEFORE = 60;

const DENIAL_MESSAGES: Record<JoinDenialReason, string> = {
  MEETING_CANCELLED: 'This class was cancelled.',
  MEETING_ENDED: 'This class has finished.',
  MEETING_LOCKED: 'The instructor has locked this class. No one else can join.',
  CODE_REQUIRED: 'Enter the join code your instructor gave you.',
  CODE_INVALID:
    'That code isn’t right for this class. Check it with your instructor: it may have been changed.',
  NOT_ENROLLED: 'You’re not in the group for this class. Please contact the school.',
  BANNED: 'You were removed from this class and can’t join again.',
  NOT_OPEN_YET: 'Your code is right. The class opens 15 minutes before it starts.',
  MEETING_FULL: 'This class is full. Please try again in a few minutes.',
};

const ONE_ACTIVE_CODE = 'meeting_access_codes_one_active_uq';

export class MeetingsService {
  private readonly now: () => Date;
  private readonly scope: ScopeLookup;
  private readonly timeZone: string;

  constructor(private readonly deps: MeetingsDeps) {
    this.now = deps.now ?? (() => new Date());
    this.scope = deps.scope ?? new PrismaScopeLookup(deps.db);
    this.timeZone = deps.settings.timeZone;
  }

  // Reading ---------------------------------------------------------------------------------

  async listMeetings(auth: AuthContext, query: MeetingsQuery): Promise<Page<MeetingSummaryView>> {
    const now = this.now();
    const conditions: Prisma.MeetingWhereInput[] = [meetingVisibility(auth)];
    if (query.when === 'upcoming') {
      conditions.push({ status: { in: ['SCHEDULED', 'LIVE'] }, endsAt: { gt: now } });
    } else if (query.when === 'past') {
      conditions.push({
        OR: [{ status: { in: ['ENDED', 'CANCELLED'] } }, { endsAt: { lte: now } }],
      });
    }
    if (query.from) conditions.push({ startsAt: { gte: new Date(query.from) } });
    if (query.to) conditions.push({ startsAt: { lt: new Date(query.to) } });
    if (query.groupId) conditions.push({ groupId: query.groupId });
    if (query.status) conditions.push({ status: query.status });
    if (query.q) conditions.push({ title: { contains: query.q, mode: 'insensitive' } });

    const direction = query.when === 'past' ? 'desc' : 'asc';
    return findPage(query, { AND: conditions } satisfies Prisma.MeetingWhereInput, {
      count: (where) => this.deps.db.meeting.count({ where }),
      find: async (where, skip, take) =>
        (
          await this.deps.db.meeting.findMany({
            where,
            select: meetingSelect,
            orderBy: [{ startsAt: direction }, { id: direction }],
            skip,
            take,
          })
        ).map((row) => toMeetingSummary(row, this.timeZone)),
    });
  }

  async getMeeting(auth: AuthContext, meetingId: string): Promise<MeetingDetailView> {
    const row = await this.visibleMeeting(auth, meetingId);
    return this.detail(auth, row);
  }

  // Creating and editing --------------------------------------------------------------------

  async createMeeting(
    auth: AuthContext,
    input: CreateMeetingBody,
    actor: MeetingsActor,
  ): Promise<{ meeting: MeetingDetailView; joinCode: IssuedJoinCode }> {
    assertAllowed(await canCreateMeetingForGroup(auth, input.groupId, this.scope), {
      conceal: true,
    });
    const hostId = await this.resolveHost(auth, input);

    const now = this.now();
    const instant = input.type === 'INSTANT';
    const startsAt = instant ? now : this.startFromLocal(input.startsAtLocal ?? '', now);
    const endsAt = new Date(startsAt.getTime() + input.durationMinutes * 60_000);

    const { id, joinCode } = await withTransaction(this.deps, async (tx, ctx) => {
      await assertGroupOpen(tx, input.groupId);
      const meeting = await tx.meeting.create({
        data: {
          title: input.title,
          description: input.description ?? null,
          groupId: input.groupId,
          hostId,
          type: input.type,
          status: instant ? 'LIVE' : 'SCHEDULED',
          startsAt,
          endsAt,
          startedAt: instant ? now : null,
          capacity: input.capacity ?? null,
          allowStudentMic: input.allowStudentMic ?? true,
          allowStudentCamera: input.allowStudentCamera ?? false,
          allowStudentScreenShare: input.allowStudentScreenShare ?? false,
          createdById: actor.userId,
          createdAt: now,
        },
        select: { id: true },
      });
      const code = await this.issueCode(tx, meeting.id, actor, now);
      await audit(tx, actor, AuditAction.MEETING_CREATED, AuditTarget.MEETING, meeting.id, {
        after: {
          title: input.title,
          groupId: input.groupId,
          hostId,
          type: input.type,
          status: instant ? 'LIVE' : 'SCHEDULED',
          startsAt,
          endsAt,
          capacity: input.capacity ?? null,
        },
      });
      await this.deps.outbox.write(tx, ctx, {
        type: OutboxEventType.MEETING_CREATED,
        aggregateType: 'meeting',
        aggregateId: meeting.id,
        payload: {
          meetingId: meeting.id,
          groupId: input.groupId,
          type: input.type,
          actorId: actor.userId,
        },
      });
      if (instant) this.afterCommitScheduleAutoEnd(ctx, meeting.id, endsAt);
      return { id: meeting.id, joinCode: code };
    });

    const row = await this.meetingRow(id);
    return { meeting: await this.detail(auth, row), joinCode };
  }

  async updateMeeting(
    auth: AuthContext,
    meetingId: string,
    changes: UpdateMeetingBody,
    actor: MeetingsActor,
  ): Promise<MeetingDetailView> {
    await this.managedMeeting(auth, meetingId);
    const now = this.now();

    await withTransaction(this.deps, async (tx, ctx) => {
      const status = await lockMeeting(tx, meetingId);
      const before = await tx.meeting.findUniqueOrThrow({
        where: { id: meetingId },
        select: {
          title: true,
          description: true,
          startsAt: true,
          endsAt: true,
          capacity: true,
          allowStudentMic: true,
          allowStudentCamera: true,
          allowStudentScreenShare: true,
        },
      });
      if (status !== 'SCHEDULED' && status !== 'LIVE') {
        throw new UnprocessableError(
          status === 'CANCELLED'
            ? 'This class was cancelled, so it can’t be changed.'
            : 'This class has finished, so it can’t be changed.',
          ErrorCode.INVALID_STATE_TRANSITION,
          { from: status, to: status },
        );
      }
      if (status === 'LIVE' && changes.startsAtLocal !== undefined) {
        throw new UnprocessableError(
          'This class has started, so its start time can’t change. You can change how long it lasts.',
          ErrorCode.INVALID_STATE_TRANSITION,
          { from: 'LIVE', to: 'LIVE' },
        );
      }

      let startsAt = before.startsAt;
      if (changes.startsAtLocal !== undefined) {
        startsAt = this.startFromLocal(changes.startsAtLocal, now);
      }
      const duration =
        changes.durationMinutes ??
        Math.round((before.endsAt.getTime() - before.startsAt.getTime()) / 60_000);
      const endsAt = new Date(startsAt.getTime() + duration * 60_000);
      if (status === 'LIVE' && endsAt <= now) {
        throw new ValidationError(
          [
            {
              path: 'durationMinutes',
              code: 'custom',
              message: 'That end time has already passed. Choose a longer duration.',
            },
          ],
          'That end time has already passed.',
        );
      }

      const after = {
        title: changes.title ?? before.title,
        description: changes.description === undefined ? before.description : changes.description,
        startsAt,
        endsAt,
        capacity: changes.capacity === undefined ? before.capacity : changes.capacity,
        allowStudentMic: changes.allowStudentMic ?? before.allowStudentMic,
        allowStudentCamera: changes.allowStudentCamera ?? before.allowStudentCamera,
        allowStudentScreenShare: changes.allowStudentScreenShare ?? before.allowStudentScreenShare,
      };
      const diff = changedFields(before, after, [
        'title',
        'description',
        'startsAt',
        'endsAt',
        'capacity',
        'allowStudentMic',
        'allowStudentCamera',
        'allowStudentScreenShare',
      ]);
      const changedKeys = Object.keys(diff.after);
      if (changedKeys.length === 0) return;

      await tx.meeting.update({ where: { id: meetingId }, data: diff.after });
      await audit(tx, actor, AuditAction.MEETING_UPDATED, AuditTarget.MEETING, meetingId, diff);
      const rescheduled = 'startsAt' in diff.after || 'endsAt' in diff.after;
      await this.deps.outbox.write(tx, ctx, {
        type: OutboxEventType.MEETING_UPDATED,
        aggregateType: 'meeting',
        aggregateId: meetingId,
        payload: { meetingId, changed: changedKeys, rescheduled, actorId: actor.userId },
      });
      if (status === 'LIVE' && 'endsAt' in diff.after) {
        this.afterCommitScheduleAutoEnd(ctx, meetingId, endsAt);
      }
    });
    return this.getMeeting(auth, meetingId);
  }

  // State changes ---------------------------------------------------------------------------

  async startMeeting(
    auth: AuthContext,
    meetingId: string,
    actor: MeetingsActor,
  ): Promise<MeetingDetailView> {
    await this.managedMeeting(auth, meetingId);
    const now = this.now();
    await withTransaction(this.deps, async (tx, ctx) => {
      const status = await lockMeeting(tx, meetingId);
      assertTransition(status, 'LIVE');
      const meeting = await tx.meeting.findUniqueOrThrow({
        where: { id: meetingId },
        select: { startsAt: true, endsAt: true },
      });
      if (now.getTime() < meeting.startsAt.getTime() - START_OPENS_MINUTES_BEFORE * 60_000) {
        throw new UnprocessableError(
          'You can start a class up to 1 hour before its start time.',
          ErrorCode.UNPROCESSABLE,
          { startsAt: meeting.startsAt },
        );
      }
      if (now >= meeting.endsAt) {
        throw new UnprocessableError(
          'This class’s time has passed. Change its time, or cancel it.',
          ErrorCode.UNPROCESSABLE,
          { endsAt: meeting.endsAt },
        );
      }
      await tx.meeting.update({
        where: { id: meetingId },
        data: { status: 'LIVE', startedAt: now },
      });
      await audit(tx, actor, AuditAction.MEETING_STARTED, AuditTarget.MEETING, meetingId, {
        before: { status: 'SCHEDULED' },
        after: { status: 'LIVE' },
      });
      this.afterCommitScheduleAutoEnd(ctx, meetingId, meeting.endsAt);
    });
    return this.getMeeting(auth, meetingId);
  }

  async endMeeting(
    auth: AuthContext,
    meetingId: string,
    actor: MeetingsActor,
  ): Promise<MeetingDetailView> {
    await this.managedMeeting(auth, meetingId);
    await withTransaction(this.deps, async (tx) => {
      const status = await lockMeeting(tx, meetingId);
      assertTransition(status, 'ENDED');
      await tx.meeting.update({
        where: { id: meetingId },
        data: { status: 'ENDED', endedAt: this.now() },
      });
      await audit(tx, actor, AuditAction.MEETING_ENDED, AuditTarget.MEETING, meetingId, {
        before: { status: 'LIVE' },
        after: { status: 'ENDED' },
      });
    });
    return this.getMeeting(auth, meetingId);
  }

  async cancelMeeting(
    auth: AuthContext,
    meetingId: string,
    reason: string | undefined,
    actor: MeetingsActor,
  ): Promise<MeetingDetailView> {
    const row = await this.managedMeeting(auth, meetingId);
    await withTransaction(this.deps, async (tx, ctx) => {
      const status = await lockMeeting(tx, meetingId);
      assertTransition(status, 'CANCELLED');
      await tx.meeting.update({
        where: { id: meetingId },
        data: {
          status: 'CANCELLED',
          cancelledAt: this.now(),
          cancelledById: actor.userId,
          cancellationReason: reason ?? null,
        },
      });
      await audit(tx, actor, AuditAction.MEETING_CANCELLED, AuditTarget.MEETING, meetingId, {
        before: { status: 'SCHEDULED' },
        after: { status: 'CANCELLED' },
        metadata: reason ? { reason } : {},
      });
      await this.deps.outbox.write(tx, ctx, {
        type: OutboxEventType.MEETING_CANCELLED,
        aggregateType: 'meeting',
        aggregateId: meetingId,
        payload: { meetingId, groupId: row.groupId, actorId: actor.userId },
      });
    });
    return this.getMeeting(auth, meetingId);
  }

  // Join codes ------------------------------------------------------------------------------

  /** Replaces the active code (if any) with a new one, returned once. */
  async rotateJoinCode(
    auth: AuthContext,
    meetingId: string,
    actor: MeetingsActor,
  ): Promise<IssuedJoinCode> {
    await this.managedMeeting(auth, meetingId);
    return withTransaction(this.deps, async (tx) => {
      const status = await lockMeeting(tx, meetingId);
      assertOpenForCodes(status);
      const now = this.now();
      const revoked = await tx.meetingAccessCode.updateMany({
        where: { meetingId, revokedAt: null },
        data: { revokedAt: now, revocationReason: 'ROTATED', revokedById: actor.userId },
      });
      const issued = await this.issueCode(tx, meetingId, actor, now);
      await audit(tx, actor, AuditAction.JOIN_CODE_ROTATED, AuditTarget.MEETING, meetingId, {
        metadata: { replacedActiveCode: revoked.count > 0 },
      });
      return issued;
    });
  }

  /** Admins only (the router checks the role). Students can't join until a new code is made. */
  async revokeJoinCode(
    auth: AuthContext,
    meetingId: string,
    actor: MeetingsActor,
  ): Promise<{ changed: boolean; joinCode: JoinCodeStatusView }> {
    if (!isAdmin(auth)) throw new ForbiddenError('Only admins can revoke a join code.');
    await this.visibleMeeting(auth, meetingId);
    const changed = await withTransaction(this.deps, async (tx) => {
      await lockMeeting(tx, meetingId);
      const revoked = await tx.meetingAccessCode.updateMany({
        where: { meetingId, revokedAt: null },
        data: { revokedAt: this.now(), revocationReason: 'REVOKED', revokedById: actor.userId },
      });
      if (revoked.count === 0) return false;
      await audit(tx, actor, AuditAction.JOIN_CODE_REVOKED, AuditTarget.MEETING, meetingId, {});
      return true;
    });
    return { changed, joinCode: await this.joinCodeStatus(meetingId) };
  }

  // Join eligibility (AUTHORIZATION §7) -------------------------------------------------------

  /**
   * Steps 1–2 (session, ACTIVE account) are done by `protect`. This runs 3–8: load the meeting,
   * its state, the code, enrolment or explicit access, bans, the join window and capacity.
   * Phase 10 adds the LiveKit token on top of an eligible answer.
   *
   * A meeting that doesn't exist is a 404. Every other "no" is `eligible: false` with a reason.
   */
  async checkJoin(
    auth: AuthContext,
    meetingId: string,
    rawCode: string | undefined,
    context: JoinContext,
  ): Promise<JoinEligibility> {
    const row = await this.deps.db.meeting.findUnique({
      where: { id: meetingId },
      select: meetingSelect,
    });
    if (!row) throw new NotFoundError('No class with this id.');

    const now = this.now();
    const meeting = {
      id: row.id,
      title: row.title,
      status: row.status,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      startsAtLocal: toLocalDateTime(row.startsAt, this.timeZone),
    };
    const opensAt = new Date(row.startsAt.getTime() - JOIN_OPENS_MINUTES_BEFORE * 60_000);
    const deny = (reason: JoinDenialReason): JoinEligibility => ({
      eligible: false,
      reason,
      message: DENIAL_MESSAGES[reason],
      role: null,
      opensAt: reason === 'NOT_OPEN_YET' ? opensAt : null,
      meeting,
      capabilities: null,
    });

    // 4. State and time.
    if (row.status === 'CANCELLED') return deny('MEETING_CANCELLED');
    if (row.status === 'ENDED' || now >= row.endsAt) return deny('MEETING_ENDED');

    // Hosts (admins and the group's assigned instructors) need no code (ADR-007).
    if (await canManageMeeting(auth, row, this.scope)) {
      return {
        eligible: true,
        reason: null,
        message:
          row.status === 'LIVE'
            ? 'You’re a host of this class.'
            : 'You’re a host of this class. Start it when you’re ready.',
        role: 'HOST',
        opensAt: null,
        meeting,
        capabilities: { mic: true, camera: true, screenShare: true },
      };
    }

    if (row.lockedAt) return deny('MEETING_LOCKED');

    // 5. Join code.
    if (!rawCode || rawCode.trim() === '') return deny('CODE_REQUIRED');
    if (!(await this.codeMatches(meetingId, rawCode))) {
      await this.recordWrongCode(auth, meetingId, context);
      return deny('CODE_INVALID');
    }

    // 6. Enrolment or explicit access, in a group that is still running.
    const groupOpen = row.group.status === 'ACTIVE' && row.group.course.status === 'ACTIVE';
    const enrolled =
      groupOpen &&
      hasRole(auth, 'STUDENT') &&
      ((await this.scope.hasActiveEnrollment(auth.userId, row.groupId)) ||
        (await this.scope.hasMeetingAccess(auth.userId, row.id)));
    if (!enrolled) return deny('NOT_ENROLLED');

    // 7. Restrictions.
    const ban = await this.deps.db.meetingRestriction.findFirst({
      where: {
        meetingId,
        userId: auth.userId,
        type: 'BANNED',
        liftedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { id: true },
    });
    if (ban) return deny('BANNED');

    // The join window.
    if (now < opensAt) return deny('NOT_OPEN_YET');

    // 8. Capacity: people in the room now, other than the host and the caller (a rejoin).
    const settings = await readMeetingSettings(this.deps.db);
    const capacity = row.capacity ?? settings.meetingCapacityDefault;
    const present = await this.deps.db.attendanceSession.findMany({
      where: {
        meetingId,
        leftAt: null,
        userId: { notIn: [auth.userId, row.hostId] },
      },
      distinct: ['userId'],
      select: { userId: true },
    });
    if (present.length >= capacity) return deny('MEETING_FULL');

    return {
      eligible: true,
      reason: null,
      message:
        row.status === 'LIVE'
          ? 'You can join this class.'
          : 'You can join this class. Your instructor hasn’t started it yet.',
      role: 'STUDENT',
      opensAt,
      meeting,
      capabilities: {
        mic: row.allowStudentMic,
        camera: row.allowStudentCamera,
        screenShare: row.allowStudentScreenShare,
      },
    };
  }

  // Helpers ---------------------------------------------------------------------------------

  private async codeMatches(meetingId: string, rawCode: string): Promise<boolean> {
    const code = normalizeJoinCode(rawCode);
    if (!code) return false;
    const active = await this.deps.db.meetingAccessCode.findFirst({
      where: { meetingId, revokedAt: null },
      select: { codeHash: true, expiresAt: true },
    });
    if (!active) return false;
    if (active.expiresAt && active.expiresAt <= this.now()) return false;
    return this.deps.hasher.matches(active.codeHash, meetingId, code);
  }

  /** Counts a wrong code; past the limit, records a security event (ADR-007). */
  private async recordWrongCode(
    auth: AuthContext,
    meetingId: string,
    context: JoinContext,
  ): Promise<void> {
    const decision = await this.deps.limiter.consume('join_code_failure', {
      user: auth.userId,
      meeting: meetingId,
    });
    if (decision.allowed) return;
    await this.deps.securityEvents.record(this.deps.db, {
      type: SecurityEventType.JOIN_CODE_REPEATED_FAILURES,
      severity: 'WARNING',
      userId: auth.userId,
      sessionId: auth.sessionId,
      ip: context.ip,
      ...(context.requestId ? { requestId: context.requestId } : {}),
      metadata: { meetingId },
    });
  }

  private async issueCode(
    tx: Tx,
    meetingId: string,
    actor: MeetingsActor,
    now: Date,
  ): Promise<IssuedJoinCode> {
    const code = generateJoinCode();
    try {
      await tx.meetingAccessCode.create({
        data: {
          meetingId,
          codeHash: this.deps.hasher.hash(meetingId, code),
          createdById: actor.userId,
          createdAt: now,
        },
      });
    } catch (err) {
      if (isUniqueViolation(err, ONE_ACTIVE_CODE)) {
        throw new ConflictError('Someone else changed the join code just now. Try again.');
      }
      throw err;
    }
    return { code: formatJoinCode(code), createdAt: now };
  }

  /** Converts a London wall-clock start and checks it is in the allowed range. */
  private startFromLocal(local: string, now: Date): Date {
    let startsAt: Date;
    try {
      startsAt = fromLocalDateTime(local, this.timeZone);
    } catch (err) {
      if (err instanceof NonexistentLocalTimeError) {
        throw scheduleError(
          'That time doesn’t exist in the UK: the clocks go forward an hour then. Choose another time.',
        );
      }
      throw scheduleError('Use the format YYYY-MM-DDTHH:mm.');
    }
    if (startsAt <= now) throw scheduleError('Choose a start time in the future.');
    if (startsAt.getTime() > now.getTime() + MEETING_LIMITS.maxDaysAhead * 86_400_000) {
      throw scheduleError('Classes can be scheduled up to a year ahead.');
    }
    return startsAt;
  }

  private async resolveHost(auth: AuthContext, input: CreateMeetingBody): Promise<string> {
    if (!input.hostId || input.hostId === auth.userId) return auth.userId;
    if (!isAdmin(auth)) throw new ForbiddenError('Only admins can choose another host.');
    const host = await this.deps.db.user.findUnique({
      where: { id: input.hostId },
      select: {
        status: true,
        assignments: {
          where: { groupId: input.groupId, status: 'ACTIVE' },
          select: { id: true },
        },
      },
    });
    if (!host) throw new NotFoundError('No account with this id.');
    if (host.status !== 'ACTIVE' || host.assignments.length === 0) {
      throw new UnprocessableError('The host must be an active instructor assigned to this group.');
    }
    return input.hostId;
  }

  private afterCommitScheduleAutoEnd(
    ctx: { afterCommit(hook: () => Promise<unknown> | undefined): void },
    meetingId: string,
    endsAt: Date,
  ): void {
    const runAt = new Date(endsAt.getTime() + this.deps.settings.autoEndGraceMinutes * 60_000);
    ctx.afterCommit(() => this.deps.scheduler.scheduleAutoEnd(meetingId, runAt));
  }

  private async visibleMeeting(auth: AuthContext, meetingId: string): Promise<MeetingRow> {
    const row = await this.deps.db.meeting.findFirst({
      where: { id: meetingId, ...meetingVisibility(auth) },
      select: meetingSelect,
    });
    if (!row) throw new NotFoundError('No class with this id.');
    return row;
  }

  /** The meeting, if the caller manages it: 404 if they can't see it, 403 if they only see it. */
  private async managedMeeting(auth: AuthContext, meetingId: string): Promise<MeetingRow> {
    const row = await this.visibleMeeting(auth, meetingId);
    assertAllowed(await canManageMeeting(auth, row, this.scope));
    return row;
  }

  private async meetingRow(meetingId: string): Promise<MeetingRow> {
    const row = await this.deps.db.meeting.findUnique({
      where: { id: meetingId },
      select: meetingSelect,
    });
    if (!row) throw new NotFoundError('No class with this id.');
    return row;
  }

  private async joinCodeStatus(meetingId: string): Promise<JoinCodeStatusView> {
    const active = await this.deps.db.meetingAccessCode.findFirst({
      where: { meetingId, revokedAt: null },
      select: { createdAt: true },
    });
    return { active: active !== null, createdAt: active?.createdAt ?? null };
  }

  private async detail(auth: AuthContext, row: MeetingRow): Promise<MeetingDetailView> {
    const [canManage, settings] = await Promise.all([
      canManageMeeting(auth, row, this.scope),
      readMeetingSettings(this.deps.db),
    ]);
    return toMeetingDetail(row, {
      timeZone: this.timeZone,
      defaultCapacity: settings.meetingCapacityDefault,
      joinCode: canManage ? await this.joinCodeStatus(row.id) : null,
      viewer: {
        canManage,
        canRotateJoinCode: canManage,
        canRevokeJoinCode: isAdmin(auth),
        joinsAsHost: canManage,
      },
      videoEnabled: settings.videoEnabled,
    });
  }
}

// Visibility ----------------------------------------------------------------------------------

/**
 * Meetings the caller may see. Admins see all of them; everyone else only meetings of active
 * groups in active courses, within their scope.
 */
function meetingVisibility(auth: AuthContext): Prisma.MeetingWhereInput {
  if (isAdmin(auth)) return {};
  return {
    AND: [
      visibleMeetingsWhere(auth),
      { group: { status: 'ACTIVE', course: { status: 'ACTIVE' } } },
    ],
  };
}

// Transitions and locks -----------------------------------------------------------------------

const ALLOWED: Record<MeetingStatus, readonly MeetingStatus[]> = {
  SCHEDULED: ['LIVE', 'CANCELLED'],
  LIVE: ['ENDED'],
  ENDED: [],
  CANCELLED: [],
};

const TRANSITION_MESSAGES: Record<MeetingStatus, string> = {
  SCHEDULED: 'This class hasn’t started yet.',
  LIVE: 'This class is live. End it instead.',
  ENDED: 'This class has already finished.',
  CANCELLED: 'This class was cancelled.',
};

export function canTransition(from: MeetingStatus, to: MeetingStatus): boolean {
  return ALLOWED[from].includes(to);
}

function assertTransition(from: MeetingStatus, to: MeetingStatus): void {
  if (canTransition(from, to)) return;
  throw new UnprocessableError(TRANSITION_MESSAGES[from], ErrorCode.INVALID_STATE_TRANSITION, {
    from,
    to,
  });
}

function assertOpenForCodes(status: MeetingStatus): void {
  if (status === 'SCHEDULED' || status === 'LIVE') return;
  throw new UnprocessableError(
    'This class is over, so it no longer has a join code.',
    ErrorCode.INVALID_STATE_TRANSITION,
    { from: status, to: status },
  );
}

async function lockMeeting(tx: Tx, meetingId: string): Promise<MeetingStatus> {
  const rows = await tx.$queryRaw<{ status: MeetingStatus }[]>`
    SELECT status FROM meetings WHERE id = ${meetingId}::uuid FOR NO KEY UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundError('No class with this id.');
  return row.status;
}

/** New meetings need an active group in an active course; the share lock stops an archive. */
async function assertGroupOpen(tx: Tx, groupId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ status: string; course_status: string }[]>`
    SELECT g.status, c.status AS course_status
    FROM groups g JOIN courses c ON c.id = g.course_id
    WHERE g.id = ${groupId}::uuid
    FOR SHARE OF g`;
  const row = rows[0];
  if (!row) throw new NotFoundError('No group with this id.');
  if (row.status !== 'ACTIVE' || row.course_status !== 'ACTIVE') {
    throw new UnprocessableError(
      'This group is archived. Restore it before scheduling classes.',
      ErrorCode.INVALID_STATE_TRANSITION,
    );
  }
}

function scheduleError(message: string): ValidationError {
  return new ValidationError([{ path: 'startsAtLocal', code: 'custom', message }], message);
}

async function audit(
  tx: Tx,
  actor: MeetingsActor,
  action: AuditAction,
  targetType: AuditTarget,
  targetId: string,
  data: { before?: object; after?: object; metadata?: object },
): Promise<void> {
  await writeAuditLog(tx, {
    actor: { userId: actor.userId },
    action,
    target: { type: targetType, id: targetId },
    ...data,
    ...(actor.requestId ? { requestId: actor.requestId } : {}),
  });
}
