import type { MeetingRestrictionType } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  isUniqueViolation,
  withTransaction,
  type Tx,
} from '../../infrastructure/database/transaction.js';
import {
  identityForUser,
  roomNameForMeeting,
  type MediaSource,
  type PublishCapabilities,
  type RoomModeration,
} from '../../infrastructure/livekit/livekit.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../../shared/audit/audit-log.js';
import type { AuthContext } from '../../shared/auth/auth-context.js';
import {
  NotFoundError,
  ServiceUnavailableError,
  UnprocessableError,
} from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import {
  activeRestrictions,
  applyStudentCapabilities,
  studentCapabilities,
  studentIdsOf,
} from './class-students.js';
import type { ParticipantPermissionsBody, RemoveParticipantBody } from './moderation.schemas.js';
import type { MeetingsActor, MeetingsService } from './meetings.service.js';
import type { MeetingDetailView, MeetingRow } from './meetings.views.js';

/**
 * Host controls in a live class (plan.md Phase 11, PRD INS-07/08/11, ACCESS-05/06/08): lock,
 * mute, block a microphone/camera/screen share, remove, remove for good. For the class's
 * managers only (its group's assigned instructors, and admins), and only on students.
 *
 * Where each rule is enforced:
 * - Lock and removal for good: in the database, checked by every join.
 * - Blocks: in the database and applied to the token at each join, and at once in the room.
 * - Mute: in the room only. It turns a microphone off; the student can turn it on again.
 *
 * The database is written first, so a rule holds even if LiveKit doesn't answer. If it doesn't,
 * the host is told (503) instead of seeing something reported that didn't happen; repeating the
 * action is safe. Everything is audited.
 */

export interface ModerationDeps {
  db: Database;
  logger: AppLogger;
  meetings: MeetingsService;
  /** Absent when LiveKit isn't configured. */
  rooms?: RoomModeration;
  now?: () => Date;
}

export interface ParticipantControlsView {
  user: { id: string; name: string | null };
  banned: boolean;
  blocked: PublishCapabilities;
  capabilities: PublishCapabilities;
}

export interface ModerationResult {
  participant: ParticipantControlsView;
  inRoom: boolean;
}

const BLOCK_TYPES = {
  mic: 'MIC_BLOCKED',
  camera: 'CAMERA_BLOCKED',
  screenShare: 'SCREEN_SHARE_BLOCKED',
} as const satisfies Record<keyof PublishCapabilities, MeetingRestrictionType>;

const ONE_ACTIVE_RESTRICTION = 'meeting_restrictions_one_active_uq';

export class ModerationService {
  private readonly now: () => Date;

  constructor(private readonly deps: ModerationDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** The lock, and the students with something blocked or removed for good. */
  async controls(
    auth: AuthContext,
    meetingId: string,
  ): Promise<{ locked: boolean; restricted: ParticipantControlsView[] }> {
    const row = await this.deps.meetings.requireManaged(auth, meetingId);
    const restrictions = await activeRestrictions(this.deps.db, meetingId, this.now());
    const users = await this.deps.db.user.findMany({
      where: { id: { in: [...restrictions.keys()] } },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return {
      locked: row.lockedAt !== null,
      restricted: users.map((user) => toControls(row, user, restrictions.get(user.id) ?? [])),
    };
  }

  /** Stops (or allows again) new joins. People already in the class stay. */
  async setLocked(
    auth: AuthContext,
    meetingId: string,
    locked: boolean,
    actor: MeetingsActor,
  ): Promise<MeetingDetailView> {
    await this.deps.meetings.requireManaged(auth, meetingId);
    await withTransaction(this.deps, async (tx) => {
      const before = await lockLive(tx, meetingId);
      if ((before.lockedAt !== null) === locked) return; // Already so.
      await tx.meeting.update({
        where: { id: meetingId },
        data: { lockedAt: locked ? this.now() : null },
      });
      await audit(
        tx,
        actor,
        locked ? AuditAction.MEETING_LOCKED : AuditAction.MEETING_UNLOCKED,
        meetingId,
        {},
      );
    });
    return this.deps.meetings.getMeeting(auth, meetingId);
  }

  /** Turns off what one student is publishing. They can turn it on again. */
  async mute(
    auth: AuthContext,
    meetingId: string,
    userId: string,
    source: MediaSource,
    actor: MeetingsActor,
  ): Promise<ModerationResult> {
    const { row, user } = await this.target(auth, meetingId, userId);
    const rooms = this.requireRooms();
    const { inRoom } = await this.ask(() =>
      rooms.mute(roomNameForMeeting(meetingId), identityForUser(userId), source),
    );
    if (!inRoom) throw notInClass();
    await audit(this.deps.db, actor, AuditAction.PARTICIPANT_MUTED, meetingId, {
      metadata: { userId, source },
    });
    return { participant: await this.view(row, user), inRoom };
  }

  /** Turns off every student's microphone. Hosts are left alone. */
  async muteAll(
    auth: AuthContext,
    meetingId: string,
    actor: MeetingsActor,
  ): Promise<{ muted: number }> {
    const row = await this.deps.meetings.requireManaged(auth, meetingId);
    assertLive(row.status);
    const rooms = this.requireRooms();
    const identities = new Set((await studentIdsOf(this.deps.db, row)).map(identityForUser));
    const muted = await this.ask(() =>
      rooms.muteMicrophones(roomNameForMeeting(meetingId), identities),
    );
    await audit(this.deps.db, actor, AuditAction.PARTICIPANTS_ALL_MUTED, meetingId, {
      metadata: { muted },
    });
    return { muted };
  }

  /** Blocks or unblocks one student's microphone, camera or screen share. */
  async setPermissions(
    auth: AuthContext,
    meetingId: string,
    userId: string,
    changes: ParticipantPermissionsBody,
    actor: MeetingsActor,
  ): Promise<ModerationResult> {
    const { row, user } = await this.target(auth, meetingId, userId);
    const rooms = this.requireRooms();
    const now = this.now();
    await withTransaction(this.deps, async (tx) => {
      await lockLive(tx, meetingId);
      const active = (await activeRestrictions(tx, meetingId, now, userId)).get(userId) ?? [];
      const changed: Record<string, boolean> = {};
      for (const key of Object.keys(BLOCK_TYPES) as (keyof typeof BLOCK_TYPES)[]) {
        const allow = changes[key];
        const type = BLOCK_TYPES[key];
        if (allow === undefined || allow === !active.includes(type)) continue;
        if (allow) await lift(tx, meetingId, userId, type, actor, now);
        else await restrict(tx, meetingId, userId, type, undefined, actor, now);
        changed[key] = allow;
      }
      if (Object.keys(changed).length === 0) return;
      await audit(tx, actor, AuditAction.PARTICIPANT_PERMISSIONS_CHANGED, meetingId, {
        metadata: { userId, allowed: changed },
      });
    });
    const { updated } = await this.ask(
      () => applyStudentCapabilities({ db: this.deps.db, rooms, now: this.now }, meetingId, userId),
      'Saved, but we couldn’t change it in the class just now. Try again.',
    );
    return { participant: await this.view(row, user), inRoom: updated > 0 };
  }

  /** Disconnects one student. With `ban`, they can't come back into this class. */
  async remove(
    auth: AuthContext,
    meetingId: string,
    userId: string,
    input: RemoveParticipantBody,
    actor: MeetingsActor,
  ): Promise<ModerationResult> {
    const { row, user } = await this.target(auth, meetingId, userId);
    const rooms = this.requireRooms();
    const now = this.now();
    if (input.ban) {
      await withTransaction(this.deps, async (tx) => {
        await lockLive(tx, meetingId);
        const active = (await activeRestrictions(tx, meetingId, now, userId)).get(userId) ?? [];
        if (active.includes('BANNED')) return;
        await restrict(tx, meetingId, userId, 'BANNED', input.reason, actor, now);
        await audit(tx, actor, AuditAction.PARTICIPANT_BANNED, meetingId, {
          metadata: { userId, ...(input.reason ? { reason: input.reason } : {}) },
        });
      });
    }
    const { inRoom } = await this.ask(
      () => rooms.remove(roomNameForMeeting(meetingId), identityForUser(userId)),
      input.ban
        ? 'They can’t join again, but we couldn’t disconnect them just now. Try again.'
        : undefined,
    );
    if (!input.ban) {
      if (!inRoom) throw notInClass();
      await audit(this.deps.db, actor, AuditAction.PARTICIPANT_REMOVED, meetingId, {
        metadata: { userId, ...(input.reason ? { reason: input.reason } : {}) },
      });
    }
    return { participant: await this.view(row, user), inRoom };
  }

  /** Lets a student who was removed for good join this class again. */
  async unban(
    auth: AuthContext,
    meetingId: string,
    userId: string,
    actor: MeetingsActor,
  ): Promise<ParticipantControlsView> {
    const { row, user } = await this.target(auth, meetingId, userId);
    const now = this.now();
    await withTransaction(this.deps, async (tx) => {
      await lockLive(tx, meetingId);
      if ((await lift(tx, meetingId, userId, 'BANNED', actor, now)) === 0) return;
      await audit(tx, actor, AuditAction.PARTICIPANT_UNBANNED, meetingId, { metadata: { userId } });
    });
    return this.view(row, user);
  }

  // Helpers ---------------------------------------------------------------------------------

  /**
   * The live class and the student. Someone with nothing to do with this class is a 404, so a
   * host can't use these routes to look accounts up; another host is refused.
   */
  private async target(auth: AuthContext, meetingId: string, userId: string) {
    const row = await this.deps.meetings.requireManaged(auth, meetingId);
    assertLive(row.status);
    const user = await this.deps.db.user.findFirst({
      where: {
        id: userId,
        OR: [
          { enrollments: { some: { groupId: row.groupId } } },
          { assignments: { some: { groupId: row.groupId } } },
          { meetingAccess: { some: { meetingId } } },
          { attendanceSessions: { some: { meetingId } } },
          { roles: { some: { role: { name: 'ADMIN' } } } },
        ],
      },
      select: {
        id: true,
        name: true,
        roles: { select: { role: { select: { name: true } } } },
        assignments: { where: { groupId: row.groupId, status: 'ACTIVE' }, select: { id: true } },
      },
    });
    if (!user) throw new NotFoundError('That person isn’t in this class.');
    if (user.assignments.length > 0 || user.roles.some((r) => r.role.name === 'ADMIN')) {
      throw new UnprocessableError('That person is a host. You can only do this to students.');
    }
    return { row, user: { id: user.id, name: user.name } };
  }

  private async view(
    row: MeetingRow,
    user: { id: string; name: string | null },
  ): Promise<ParticipantControlsView> {
    const active = await activeRestrictions(this.deps.db, row.id, this.now(), user.id);
    return toControls(row, user, active.get(user.id) ?? []);
  }

  private requireRooms(): RoomModeration {
    if (!this.deps.rooms) throw new ServiceUnavailableError('Video isn’t set up, so no one is in.');
    return this.deps.rooms;
  }

  /** Runs a LiveKit call; if LiveKit doesn't answer, the host gets a plain 503. */
  private async ask<T>(call: () => Promise<T>, message?: string): Promise<T> {
    try {
      return await call();
    } catch (err) {
      this.deps.logger.warn({ err }, 'LiveKit did not apply a host action');
      throw new ServiceUnavailableError(
        message ?? 'The video service didn’t answer. Please try again.',
      );
    }
  }
}

function toControls(
  row: MeetingRow,
  user: { id: string; name: string | null },
  restrictions: readonly MeetingRestrictionType[],
): ParticipantControlsView {
  return {
    user,
    banned: restrictions.includes('BANNED'),
    blocked: {
      mic: restrictions.includes('MIC_BLOCKED'),
      camera: restrictions.includes('CAMERA_BLOCKED'),
      screenShare: restrictions.includes('SCREEN_SHARE_BLOCKED'),
    },
    capabilities: studentCapabilities(row, restrictions),
  };
}

async function restrict(
  tx: Tx,
  meetingId: string,
  userId: string,
  type: MeetingRestrictionType,
  reason: string | undefined,
  actor: MeetingsActor,
  now: Date,
): Promise<void> {
  // One that has expired still holds the "one active" place: lift it first.
  await lift(tx, meetingId, userId, type, actor, now);
  try {
    await tx.meetingRestriction.create({
      data: {
        meetingId,
        userId,
        type,
        reason: reason ?? null,
        createdById: actor.userId,
        createdAt: now,
      },
    });
  } catch (err) {
    // Can't happen while the class row is locked; be clear if it ever does.
    if (isUniqueViolation(err, ONE_ACTIVE_RESTRICTION)) {
      throw new UnprocessableError('Someone else just changed this. Try again.');
    }
    throw err;
  }
}

async function lift(
  tx: Tx,
  meetingId: string,
  userId: string,
  type: MeetingRestrictionType,
  actor: MeetingsActor,
  now: Date,
): Promise<number> {
  const { count } = await tx.meetingRestriction.updateMany({
    where: { meetingId, userId, type, liftedAt: null },
    data: { liftedAt: now, liftedById: actor.userId },
  });
  return count;
}

async function lockLive(tx: Tx, meetingId: string): Promise<{ lockedAt: Date | null }> {
  const rows = await tx.$queryRaw<{ status: string; lockedAt: Date | null }[]>`
    SELECT status, locked_at AS "lockedAt" FROM meetings
    WHERE id = ${meetingId}::uuid FOR NO KEY UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundError('No class with this id.');
  assertLive(row.status);
  return { lockedAt: row.lockedAt };
}

function assertLive(status: string): void {
  if (status === 'LIVE') return;
  throw new UnprocessableError(
    'You can only do this while the class is live.',
    ErrorCode.INVALID_STATE_TRANSITION,
    { from: status, to: status },
  );
}

function notInClass(): UnprocessableError {
  return new UnprocessableError('They’re not in the class now.');
}

async function audit(
  client: Parameters<typeof writeAuditLog>[0],
  actor: MeetingsActor,
  action: AuditAction,
  meetingId: string,
  data: { metadata?: object },
): Promise<void> {
  await writeAuditLog(client, {
    actor: { userId: actor.userId },
    action,
    target: { type: AuditTarget.MEETING, id: meetingId },
    ...data,
    ...(actor.requestId ? { requestId: actor.requestId } : {}),
  });
}
