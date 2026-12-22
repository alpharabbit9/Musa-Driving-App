import type { MeetingStatus, Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  isUniqueViolation,
  withTransaction,
  type Tx,
} from '../../infrastructure/database/transaction.js';
import {
  createClassToken,
  identityForUser,
  roomNameForMeeting,
  type LiveKitConfig,
  type RoomControl,
  type RoomModeration,
} from '../../infrastructure/livekit/livekit.js';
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
  RateLimitedError,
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
  activeRestrictions,
  applyStudentCapabilities,
  studentCapabilities,
} from './class-students.js';
import {
  formatJoinCode,
  generateJoinCode,
  joinLink,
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
import { PHOTO_LIMITS, type ProfilePhotoService } from '../users/profile-photo.service.js';

/**
 * Meetings, scheduling, join codes, join eligibility (plan.md Phase 6) and the video room
 * (Phase 10: an eligible join to a live class gets a LiveKit token; starting a class opens its
 * room, ending it closes the room and disconnects everyone).
 *
 * Scope (meetings.policy.ts): a meeting belongs to one group. Admins manage every meeting; an
 * instructor manages the meetings of the groups they are actively assigned to; students see the
 * meetings of the active groups they are enrolled in. A meeting outside the caller's scope
 * answers 404.
 *
 * States: SCHEDULED → LIVE → ENDED, and SCHEDULED → CANCELLED. Instant meetings are created
 * LIVE. Anything else is 422 INVALID_STATE_TRANSITION with `details.from` / `details.to`.
 *
 * Join codes (ADR-007): one active code per meeting, made with the meeting. Its managers can see,
 * share and rotate it; only admins can revoke it. A code also finds its class on its own, so a
 * link or a typed code is enough to ask to join (Phase 13). It never lets anyone in by itself:
 * every way in ends in `checkJoin`.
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
  settings: {
    timeZone: string;
    autoEndGraceMinutes: number;
    /** The join website's address. Without it, codes have no link. */
    webBaseUrl?: string | undefined;
  };
  scope?: ScopeLookup;
  now?: () => Date;
  /** Absent when LiveKit isn't configured: no class can be entered, whatever the setting. */
  video?: MeetingVideo;
  /** Adds photo links for the host and for people in the room. Absent without file storage. */
  photos?: Pick<ProfilePhotoService, 'attach' | 'readUrl'>;
}

export interface MeetingVideo {
  config: LiveKitConfig;
  rooms: RoomControl & RoomModeration;
}

/** How long a room token is valid for connecting (A6). A reconnect asks for a new one. */
export const CLASS_TOKEN_TTL_SECONDS = 10 * 60;
/** Room places on top of the class capacity, for hosts and admins dropping in. */
const ROOM_HOST_PLACES = 10;

export interface RoomConnection {
  url: string;
  token: string;
  room: string;
  identity: string;
  expiresAt: Date;
}

export interface IssuedJoinCode {
  code: string;
  /** Null when the website isn't set up (WEB_BASE_URL). */
  link: string | null;
  createdAt: Date;
}

/** What hosts share. `code` is null when there is none, or it was made before Phase 13. */
export interface SharedJoinCode {
  active: boolean;
  code: string | null;
  link: string | null;
  createdAt: Date | null;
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
  /** How to enter the room: only when eligible, the class is live and video is on. */
  connection: RoomConnection | null;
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
const ONE_CLASS_PER_CODE = 'meeting_access_codes_active_lookup_uq';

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
    // A live class that runs late stays with the current ones until it ends (see `isOver`).
    const liveCutoff = new Date(now.getTime() - this.overrunMs);
    const conditions: Prisma.MeetingWhereInput[] = [meetingVisibility(auth)];
    if (query.when === 'upcoming') {
      conditions.push({
        OR: [
          { status: 'SCHEDULED', endsAt: { gt: now } },
          { status: 'LIVE', endsAt: { gt: liveCutoff } },
        ],
      });
    } else if (query.when === 'past') {
      conditions.push({
        OR: [
          { status: { in: ['ENDED', 'CANCELLED'] } },
          { status: 'SCHEDULED', endsAt: { lte: now } },
          { status: 'LIVE', endsAt: { lte: liveCutoff } },
        ],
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

  /** How long a live class may run past its planned end before the worker ends it. */
  private get overrunMs(): number {
    return this.deps.settings.autoEndGraceMinutes * 60_000;
  }

  /**
   * Past its time. A live class that runs late isn't over until a host or the worker ends it:
   * the people in it must be able to come back after a dropped connection.
   */
  private isOver(row: { status: MeetingStatus; endsAt: Date }, now: Date): boolean {
    const overrun = row.status === 'LIVE' ? this.overrunMs : 0;
    return now.getTime() >= row.endsAt.getTime() + overrun;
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
      if (instant) {
        await tx.meeting.update({
          where: { id: meeting.id },
          data: { providerRoomName: roomNameForMeeting(meeting.id) },
        });
        this.afterCommitScheduleAutoEnd(ctx, meeting.id, endsAt);
        ctx.afterCommit(() => this.openRoom(meeting.id));
      }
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
    await this.requireManaged(auth, meetingId);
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
      if (status === 'LIVE' && changedKeys.some((key) => key.startsWith('allowStudent'))) {
        ctx.afterCommit(() => this.applyStudentSettings(meetingId));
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
    await this.requireManaged(auth, meetingId);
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
        data: { status: 'LIVE', startedAt: now, providerRoomName: roomNameForMeeting(meetingId) },
      });
      await audit(tx, actor, AuditAction.MEETING_STARTED, AuditTarget.MEETING, meetingId, {
        before: { status: 'SCHEDULED' },
        after: { status: 'LIVE' },
      });
      this.afterCommitScheduleAutoEnd(ctx, meetingId, meeting.endsAt);
      ctx.afterCommit(() => this.openRoom(meetingId));
    });
    return this.getMeeting(auth, meetingId);
  }

  async endMeeting(
    auth: AuthContext,
    meetingId: string,
    actor: MeetingsActor,
  ): Promise<MeetingDetailView> {
    await this.requireManaged(auth, meetingId);
    await withTransaction(this.deps, async (tx, ctx) => {
      const status = await lockMeeting(tx, meetingId);
      assertTransition(status, 'ENDED');
      ctx.afterCommit(() => this.closeRoom(meetingId));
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
    const row = await this.requireManaged(auth, meetingId);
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

  /** The current code and link, for the people who run the class. */
  async getJoinCode(auth: AuthContext, meetingId: string): Promise<SharedJoinCode> {
    const row = await this.requireManaged(auth, meetingId);
    assertOpenForCodes(row.status);
    const active = await this.deps.db.meetingAccessCode.findFirst({
      where: { meetingId, revokedAt: null },
      select: { codeCipher: true, createdAt: true },
    });
    const code = active?.codeCipher ? this.deps.hasher.unseal(meetingId, active.codeCipher) : null;
    return {
      active: active !== null,
      code: code ? formatJoinCode(code) : null,
      link: code ? joinLink(this.deps.settings.webBaseUrl, code) : null,
      createdAt: active?.createdAt ?? null,
    };
  }

  /** Replaces the active code (if any) with a new one. The old link stops working too. */
  async rotateJoinCode(
    auth: AuthContext,
    meetingId: string,
    actor: MeetingsActor,
  ): Promise<IssuedJoinCode> {
    await this.requireManaged(auth, meetingId);
    return withTransaction(this.deps, async (tx) => {
      const status = await lockMeeting(tx, meetingId);
      assertOpenForCodes(status);
      const now = this.now();
      const revoked = await tx.meetingAccessCode.updateMany({
        where: { meetingId, revokedAt: null },
        data: {
          revokedAt: now,
          revocationReason: 'ROTATED',
          revokedById: actor.userId,
          codeCipher: null,
        },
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
        data: {
          revokedAt: this.now(),
          revocationReason: 'REVOKED',
          revokedById: actor.userId,
          codeCipher: null,
        },
      });
      if (revoked.count === 0) return false;
      await audit(tx, actor, AuditAction.JOIN_CODE_REVOKED, AuditTarget.MEETING, meetingId, {});
      return true;
    });
    return { changed, joinCode: await this.joinCodeStatus(meetingId) };
  }

  // Join eligibility (AUTHORIZATION §7) -------------------------------------------------------

  /**
   * Joining with only a code or link: finds the class, then asks `checkJoin` like any other way
   * in. An unknown, replaced or revoked code gets one generic answer that says nothing about
   * which classes exist, and wrong guesses are limited per person and per network.
   */
  async joinByCode(
    auth: AuthContext,
    rawCode: string,
    context: JoinContext,
  ): Promise<JoinEligibility> {
    const code = normalizeJoinCode(rawCode);
    const found = code
      ? await this.deps.db.meetingAccessCode.findFirst({
          where: { lookupHash: this.deps.hasher.lookupHash(code), revokedAt: null },
          select: { meetingId: true },
        })
      : null;
    if (!code || !found) {
      await this.recordWrongGuess(auth, context);
      throw new NotFoundError(
        'That code doesn’t match a class. Check it with your instructor: it may have been changed.',
        ErrorCode.JOIN_CODE_UNKNOWN,
      );
    }
    return this.checkJoin(auth, found.meetingId, code, context);
  }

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
      connection: null,
    });

    // 4. State and time.
    if (row.status === 'CANCELLED') return deny('MEETING_CANCELLED');
    if (row.status === 'ENDED' || this.isOver(row, now)) return deny('MEETING_ENDED');

    const settings = await readMeetingSettings(this.deps.db);

    // Hosts (admins and the group's assigned instructors) need no code (ADR-007).
    if (await canManageMeeting(auth, row, this.scope)) {
      const capabilities = { mic: true, camera: true, screenShare: true };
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
        capabilities,
        connection: await this.connection(auth, row, 'HOST', capabilities, settings.videoEnabled),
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
    const groupOpen = row.group.status === 'ACTIVE';
    const enrolled =
      groupOpen &&
      hasRole(auth, 'STUDENT') &&
      ((await this.scope.hasActiveEnrollment(auth.userId, row.groupId)) ||
        (await this.scope.hasMeetingAccess(auth.userId, row.id)));
    if (!enrolled) return deny('NOT_ENROLLED');

    // 7. Restrictions.
    const restrictions =
      (await activeRestrictions(this.deps.db, meetingId, now, auth.userId)).get(auth.userId) ?? [];
    if (restrictions.includes('BANNED')) return deny('BANNED');

    // The join window. Once the host has started the class (possibly early), it's open.
    if (row.status !== 'LIVE' && now < opensAt) return deny('NOT_OPEN_YET');

    // 8. Capacity: people in the room now, other than the host and the caller (a rejoin).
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

    const capabilities = studentCapabilities(row, restrictions);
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
      capabilities,
      connection: await this.connection(auth, row, 'STUDENT', capabilities, settings.videoEnabled),
    };
  }

  /** The room token, for an eligible person in a live class while video is on. */
  private async connection(
    auth: AuthContext,
    row: MeetingRow,
    role: 'HOST' | 'STUDENT',
    capabilities: { mic: boolean; camera: boolean; screenShare: boolean },
    videoEnabled: boolean,
  ): Promise<RoomConnection | null> {
    const video = this.deps.video;
    if (!video || !videoEnabled || row.status !== 'LIVE') return null;
    const room = roomNameForMeeting(row.id);
    // Classes started before Phase 10 have no room name yet.
    await this.deps.db.meeting.updateMany({
      where: { id: row.id, providerRoomName: null },
      data: { providerRoomName: room },
    });
    const person = await this.deps.db.user.findUnique({
      where: { id: auth.userId },
      select: { name: true, profilePhoto: { select: { storageKey: true } } },
    });
    const identity = identityForUser(auth.userId);
    const token = await createClassToken(video.config, {
      identity,
      name: person?.name?.trim() || 'Participant',
      room,
      role,
      capabilities,
      photoUrl:
        (await this.deps.photos?.readUrl(
          person?.profilePhoto?.storageKey,
          PHOTO_LIMITS.roomUrlSeconds,
        )) ?? null,
      sessionId: auth.sessionId,
      ttlSeconds: CLASS_TOKEN_TTL_SECONDS,
    });
    return {
      url: video.config.url,
      token,
      room,
      identity,
      expiresAt: new Date(this.now().getTime() + CLASS_TOKEN_TTL_SECONDS * 1000),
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

  /** Counts a code that matched no class. Past the limit: a security event, and 429. */
  private async recordWrongGuess(auth: AuthContext, context: JoinContext): Promise<void> {
    const decision = await this.deps.limiter.consume('join_code_guess', {
      user: auth.userId,
      ip: context.ip,
    });
    if (decision.allowed) return;
    await this.deps.securityEvents.record(this.deps.db, {
      type: SecurityEventType.JOIN_CODE_REPEATED_FAILURES,
      severity: 'WARNING',
      userId: auth.userId,
      sessionId: auth.sessionId,
      ip: context.ip,
      ...(context.requestId ? { requestId: context.requestId } : {}),
      metadata: { lookup: true },
    });
    throw new RateLimitedError(
      decision.retryAfterSeconds,
      'Too many wrong codes. Wait a few minutes, then check the code with your instructor.',
    );
  }

  /** A code no active class uses. A clash is a 1 in 10^11 chance per class, but costs one read. */
  private async freshCode(tx: Tx): Promise<{ code: string; lookupHash: string }> {
    for (;;) {
      const code = generateJoinCode();
      const lookupHash = this.deps.hasher.lookupHash(code);
      const taken = await tx.meetingAccessCode.findFirst({
        where: { lookupHash, revokedAt: null },
        select: { id: true },
      });
      if (!taken) return { code, lookupHash };
    }
  }

  private async issueCode(
    tx: Tx,
    meetingId: string,
    actor: MeetingsActor,
    now: Date,
  ): Promise<IssuedJoinCode> {
    const { code, lookupHash } = await this.freshCode(tx);
    try {
      await tx.meetingAccessCode.create({
        data: {
          meetingId,
          codeHash: this.deps.hasher.hash(meetingId, code),
          lookupHash,
          codeCipher: this.deps.hasher.seal(meetingId, code),
          createdById: actor.userId,
          createdAt: now,
        },
      });
    } catch (err) {
      if (isUniqueViolation(err, ONE_ACTIVE_CODE) || isUniqueViolation(err, ONE_CLASS_PER_CODE)) {
        throw new ConflictError('Someone else changed the join code just now. Try again.');
      }
      throw err;
    }
    return {
      code: formatJoinCode(code),
      link: joinLink(this.deps.settings.webBaseUrl, code),
      createdAt: now,
    };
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

  /**
   * Opens the class's room with its limits. Best effort: if LiveKit doesn't answer, the first
   * join opens it anyway (with LiveKit's defaults), so starting a class never fails on video.
   */
  private async openRoom(meetingId: string): Promise<void> {
    const video = this.deps.video;
    if (!video) return;
    try {
      const [row, settings] = await Promise.all([
        this.deps.db.meeting.findUnique({ where: { id: meetingId }, select: { capacity: true } }),
        readMeetingSettings(this.deps.db),
      ]);
      const capacity = row?.capacity ?? settings.meetingCapacityDefault;
      await video.rooms.open(roomNameForMeeting(meetingId), {
        maxParticipants: capacity + ROOM_HOST_PLACES,
      });
    } catch (err) {
      this.deps.logger.warn({ err, meetingId }, 'Could not open the LiveKit room');
    }
  }

  /**
   * A live class changed what students may use: applies it to the students already in the room.
   * Best effort, because the setting is saved and every later join follows it.
   */
  private async applyStudentSettings(meetingId: string): Promise<void> {
    const video = this.deps.video;
    if (!video) return;
    try {
      await applyStudentCapabilities(
        { db: this.deps.db, rooms: video.rooms, now: this.now },
        meetingId,
      );
    } catch (err) {
      this.deps.logger.warn({ err, meetingId }, 'Could not apply class settings in the room');
    }
  }

  /**
   * Closes the room: everyone is disconnected. If LiveKit doesn't answer, the attendance
   * clean-up job closes it on its next run.
   */
  private async closeRoom(meetingId: string): Promise<void> {
    const video = this.deps.video;
    if (!video) return;
    try {
      await video.rooms.close(roomNameForMeeting(meetingId));
    } catch (err) {
      this.deps.logger.warn({ err, meetingId }, 'Could not close the LiveKit room');
    }
  }

  private afterCommitScheduleAutoEnd(
    ctx: { afterCommit(hook: () => Promise<unknown> | undefined): void },
    meetingId: string,
    endsAt: Date,
  ): void {
    const runAt = new Date(endsAt.getTime() + this.overrunMs);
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

  /**
   * The meeting, if the caller manages it: 404 if they can't see it, 403 if they only see it.
   * Also the gate for host controls and attendance (moderation.service.ts, attendance.service.ts).
   */
  async requireManaged(auth: AuthContext, meetingId: string): Promise<MeetingRow> {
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
    const view = toMeetingDetail(row, {
      timeZone: this.timeZone,
      defaultCapacity: settings.meetingCapacityDefault,
      joinCode: canManage ? await this.joinCodeStatus(row.id) : null,
      viewer: {
        canManage,
        canRotateJoinCode: canManage,
        canRevokeJoinCode: isAdmin(auth),
        joinsAsHost: canManage,
      },
      videoEnabled: settings.videoEnabled && this.deps.video !== undefined,
    });
    await this.deps.photos?.attach([view.host]);
    return view;
  }
}

// Visibility ----------------------------------------------------------------------------------

/**
 * Meetings the caller may see. Admins see all of them; everyone else only meetings of active
 * groups, within their scope.
 */
function meetingVisibility(auth: AuthContext): Prisma.MeetingWhereInput {
  if (isAdmin(auth)) return {};
  return {
    AND: [visibleMeetingsWhere(auth), { group: { status: 'ACTIVE' } }],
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

/** New meetings need an active group; the share lock stops an archive meanwhile. */
async function assertGroupOpen(tx: Tx, groupId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ status: string }[]>`
    SELECT status FROM groups WHERE id = ${groupId}::uuid FOR SHARE`;
  const row = rows[0];
  if (!row) throw new NotFoundError('No group with this id.');
  if (row.status !== 'ACTIVE') {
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
