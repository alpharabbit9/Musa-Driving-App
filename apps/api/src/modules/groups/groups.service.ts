import type { GroupStatus, Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  isUniqueViolation,
  withTransaction,
  type Tx,
} from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { OutboxEventType, type OutboxWriter } from '../../infrastructure/outbox/outbox.js';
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
  ForbiddenError,
  NotFoundError,
  UnprocessableError,
} from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { findPage, type Page } from '../../shared/http/pagination.js';
import {
  canListGroupEnrollments,
  canTeachGroup,
  canViewGroup,
  visibleGroupsWhere,
} from './groups.policy.js';
import type {
  CreateGroupBody,
  EnrollmentsQuery,
  GroupsQuery,
  UpdateGroupBody,
} from './groups.schemas.js';
import {
  assignmentSelect,
  enrollmentSelect,
  groupSelect,
  toAssignmentView,
  toEnrollmentView,
  toGroupView,
  type AssignmentView,
  type EnrollmentView,
  type GroupDetailView,
  type GroupSummaryView,
} from './groups.views.js';
import type { ProfilePhotoService } from '../users/profile-photo.service.js';
import type { AccessChanged } from '../meetings/room-guard.js';

/**
 * Groups, enrolments and instructor assignments (plan.md Phase 5). The school teaches one
 * course (Driving Theory), so groups stand on their own: there is no course above them.
 *
 * Visibility (groups.policy.ts): admins see everything, including archived records;
 * instructors see the active groups they are assigned to, and their students; students see the
 * active groups they are enrolled in. Reads of a record outside the caller's scope answer 404,
 * so its existence is not revealed.
 *
 * Writes are admin-only (the router checks the role) and run in a transaction with an audit
 * row. Groups are archived, never deleted; enrolments and assignments are ended
 * (status REMOVED), never deleted, so history is kept. Repeating a change is a no-op that
 * answers `changed: false`, and the partial unique indexes stop two concurrent requests from
 * creating duplicate active rows.
 */

/** The signed-in admin making a change. */
export interface GroupsActor {
  userId: string;
  requestId?: string;
}

export interface GroupsDeps {
  db: Database;
  logger: AppLogger;
  outbox: OutboxWriter;
  scope?: ScopeLookup;
  /** Takes someone who lost access out of any live class they're in. */
  accessChanged?: AccessChanged;
  /** Adds photo links to the people in a group. Absent without file storage. */
  photos?: Pick<ProfilePhotoService, 'attach'>;
  now?: () => Date;
}

const ONE_ACTIVE_ENROLLMENT = 'enrollments_one_active_uq';
const ONE_ACTIVE_ASSIGNMENT = 'instructor_assignments_one_active_uq';

const byName = [{ name: 'asc' }, { id: 'asc' }] as const;

export class GroupsService {
  private readonly now: () => Date;
  private readonly scope: ScopeLookup;

  constructor(private readonly deps: GroupsDeps) {
    this.now = deps.now ?? (() => new Date());
    this.scope = deps.scope ?? new PrismaScopeLookup(deps.db);
  }

  // Groups: reading -------------------------------------------------------------------------

  async listGroups(auth: AuthContext, query: GroupsQuery): Promise<Page<GroupSummaryView>> {
    if ((query.studentId || query.instructorId) && !isAdmin(auth)) {
      throw new ForbiddenError('Only admins can list another person’s groups.');
    }
    const where: Prisma.GroupWhereInput = {
      AND: [
        groupVisibility(auth),
        statusWhere(auth, query.status),
        query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
        query.studentId
          ? { enrollments: { some: { studentId: query.studentId, status: 'ACTIVE' } } }
          : {},
        query.instructorId
          ? { assignments: { some: { instructorId: query.instructorId, status: 'ACTIVE' } } }
          : {},
      ],
    };
    return findPage(query, where, {
      count: (w) => this.deps.db.group.count({ where: w }),
      find: async (w, skip, take) =>
        this.withPhotos(
          (
            await this.deps.db.group.findMany({
              where: w,
              select: groupSelect,
              orderBy: [...byName],
              skip,
              take,
            })
          ).map(toGroupView),
        ),
    });
  }

  async getGroup(auth: AuthContext, groupId: string): Promise<GroupDetailView> {
    assertAllowed(await canViewGroup(auth, groupId, this.scope), { conceal: true });
    const row = await this.deps.db.group.findFirst({
      where: { id: groupId, ...groupVisibility(auth) },
      select: groupSelect,
    });
    if (!row) throw new NotFoundError('No group with this id.');
    const view = toGroupView(row);
    await this.withPhotos([view]);
    return {
      ...view,
      viewer: {
        canManage: isAdmin(auth),
        canTeach: await canTeachGroup(auth, groupId, this.scope),
      },
    };
  }

  /** The student's own groups (`GET /users/me/groups`), A to Z. */
  async myGroups(auth: AuthContext): Promise<GroupSummaryView[]> {
    if (!hasRole(auth, 'STUDENT')) return [];
    const rows = await this.deps.db.group.findMany({
      where: {
        ...activeOnly,
        enrollments: { some: { studentId: auth.userId, status: 'ACTIVE' } },
      },
      select: groupSelect,
      orderBy: [...byName],
      take: 100,
    });
    return this.withPhotos(rows.map(toGroupView));
  }

  /** The groups an instructor teaches (`GET /instructor/groups`). */
  async teachingGroups(auth: AuthContext): Promise<GroupSummaryView[]> {
    const rows = await this.deps.db.group.findMany({
      where: {
        ...activeOnly,
        assignments: { some: { instructorId: auth.userId, status: 'ACTIVE' } },
      },
      select: groupSelect,
      orderBy: [...byName],
      take: 100,
    });
    return this.withPhotos(rows.map(toGroupView));
  }

  // Groups: changes -------------------------------------------------------------------------

  async createGroup(input: CreateGroupBody, actor: GroupsActor): Promise<GroupDetailView> {
    const id = await withTransaction(this.deps, async (tx) => {
      const group = await tx.group.create({
        data: {
          name: input.name,
          description: input.description ?? null,
          createdById: actor.userId,
          createdAt: this.now(),
        },
        select: { id: true },
      });
      await audit(tx, actor, AuditAction.GROUP_CREATED, AuditTarget.GROUP, group.id, {
        after: { name: input.name },
      });
      return group.id;
    });
    return this.adminGroupView(id);
  }

  async updateGroup(
    groupId: string,
    changes: UpdateGroupBody,
    actor: GroupsActor,
  ): Promise<GroupDetailView> {
    await withTransaction(this.deps, async (tx) => {
      await lockGroup(tx, groupId);
      const before = await tx.group.findUniqueOrThrow({
        where: { id: groupId },
        select: { name: true, description: true },
      });
      const after = {
        name: changes.name ?? before.name,
        description: changes.description === undefined ? before.description : changes.description,
      };
      const diff = changedFields(before, after, ['name', 'description']);
      if (Object.keys(diff.after).length === 0) return;
      await tx.group.update({ where: { id: groupId }, data: diff.after });
      await audit(tx, actor, AuditAction.GROUP_UPDATED, AuditTarget.GROUP, groupId, diff);
    });
    return this.adminGroupView(groupId);
  }

  /**
   * Archived groups disappear for students and instructors at once. Enrolments and
   * assignments are kept, so restoring the group brings everyone back.
   *
   * The group's upcoming classes (scheduled, not yet over) are cancelled in the same
   * transaction, so nobody is reminded of a class that can no longer happen; restoring the group
   * does not bring them back. A live class must be ended first. Classes whose time has already
   * passed without being started are left as they are (history).
   */
  async archiveGroup(
    groupId: string,
    actor: GroupsActor,
  ): Promise<{ changed: boolean; cancelledClasses: number; group: GroupDetailView }> {
    const result = await withTransaction(this.deps, async (tx, ctx) => {
      // The group lock stops new classes being scheduled meanwhile (they take a share lock).
      const { status } = await lockGroup(tx, groupId);
      if (status === 'ARCHIVED') return { changed: false, cancelledClasses: 0 };
      const now = this.now();
      const classes = await tx.$queryRaw<{ id: string; status: string; title: string }[]>`
        SELECT id, status, title FROM meetings
        WHERE group_id = ${groupId}::uuid
          AND (status = 'LIVE' OR (status = 'SCHEDULED' AND ends_at > ${now}))
        ORDER BY starts_at
        FOR NO KEY UPDATE`;
      const live = classes.find((row) => row.status === 'LIVE');
      if (live) {
        throw new UnprocessableError(
          `“${live.title}” is live now. End it before archiving the group.`,
          ErrorCode.INVALID_STATE_TRANSITION,
          { meetingId: live.id },
        );
      }
      for (const meeting of classes) {
        await tx.meeting.update({
          where: { id: meeting.id },
          data: {
            status: 'CANCELLED',
            cancelledAt: now,
            cancelledById: actor.userId,
            cancellationReason: GROUP_ARCHIVED_REASON,
          },
        });
        await audit(tx, actor, AuditAction.MEETING_CANCELLED, AuditTarget.MEETING, meeting.id, {
          before: { status: 'SCHEDULED' },
          after: { status: 'CANCELLED' },
          metadata: { reason: GROUP_ARCHIVED_REASON, groupId },
        });
        // Clears the class's reminders. No cancellation notice goes out: the group is archived,
        // so its students no longer see it (outbox-dispatcher.ts).
        await this.deps.outbox.write(tx, ctx, {
          type: OutboxEventType.MEETING_CANCELLED,
          aggregateType: 'meeting',
          aggregateId: meeting.id,
          payload: { meetingId: meeting.id, groupId, actorId: actor.userId },
        });
      }
      await tx.group.update({
        where: { id: groupId },
        data: { status: 'ARCHIVED', archivedAt: now },
      });
      await audit(tx, actor, AuditAction.GROUP_ARCHIVED, AuditTarget.GROUP, groupId, {
        before: { status: 'ACTIVE' },
        after: { status: 'ARCHIVED' },
        metadata: { cancelledMeetingIds: classes.map((row) => row.id) },
      });
      return { changed: true, cancelledClasses: classes.length };
    });
    return { ...result, group: await this.adminGroupView(groupId) };
  }

  async restoreGroup(
    groupId: string,
    actor: GroupsActor,
  ): Promise<{ changed: boolean; group: GroupDetailView }> {
    const changed = await withTransaction(this.deps, async (tx) => {
      const { status } = await lockGroup(tx, groupId);
      if (status === 'ACTIVE') return false;
      await tx.group.update({
        where: { id: groupId },
        data: { status: 'ACTIVE', archivedAt: null },
      });
      await audit(tx, actor, AuditAction.GROUP_RESTORED, AuditTarget.GROUP, groupId, {
        before: { status: 'ARCHIVED' },
        after: { status: 'ACTIVE' },
      });
      return true;
    });
    return { changed, group: await this.adminGroupView(groupId) };
  }

  // Enrolments ------------------------------------------------------------------------------

  async listEnrollments(
    auth: AuthContext,
    groupId: string,
    query: EnrollmentsQuery,
  ): Promise<Page<EnrollmentView>> {
    // Hide the group from people who can't see it; forbid students who can.
    assertAllowed(await canViewGroup(auth, groupId, this.scope), { conceal: true });
    assertAllowed(await canListGroupEnrollments(auth, groupId, this.scope));
    if (!isAdmin(auth)) {
      const open = await this.deps.db.group.count({ where: { id: groupId, ...activeOnly } });
      if (open === 0) throw new NotFoundError('No group with this id.');
    }
    const showPhone = isAdmin(auth);
    const where: Prisma.EnrollmentWhereInput = {
      groupId,
      ...(query.status === 'ACTIVE' ? { status: 'ACTIVE' } : {}),
    };
    return findPage(query, where, {
      count: (w) => this.deps.db.enrollment.count({ where: w }),
      find: async (w, skip, take) => {
        const rows = await this.deps.db.enrollment.findMany({
          where: w,
          select: enrollmentSelect,
          orderBy: [{ status: 'asc' }, { student: { name: 'asc' } }, { id: 'asc' }],
          skip,
          take,
        });
        const views = rows.map((row) => toEnrollmentView(row, showPhone));
        await this.deps.photos?.attach(views.map((view) => view.student));
        return views;
      },
    });
  }

  async enrol(
    groupId: string,
    studentId: string,
    actor: GroupsActor,
  ): Promise<{ changed: boolean; enrollment: EnrollmentView }> {
    try {
      return await withTransaction(this.deps, async (tx, ctx) => {
        await assertGroupOpen(tx, groupId, 'enrol students');
        await assertPerson(tx, studentId, 'STUDENT', {
          statuses: ['ACTIVE', 'PENDING_APPROVAL'],
          roleMessage: 'Only people with the student role can be enrolled.',
          statusMessage: 'This account is not active, so it can’t be enrolled.',
        });
        const existing = await tx.enrollment.findFirst({
          where: { groupId, studentId, status: 'ACTIVE' },
          select: enrollmentSelect,
        });
        if (existing) return { changed: false, enrollment: toEnrollmentView(existing, true) };

        const row = await tx.enrollment.create({
          data: { groupId, studentId, enrolledById: actor.userId, enrolledAt: this.now() },
          select: enrollmentSelect,
        });
        await audit(tx, actor, AuditAction.ENROLLMENT_ADDED, AuditTarget.ENROLLMENT, row.id, {
          after: { groupId, studentId },
        });
        await this.deps.outbox.write(tx, ctx, {
          type: OutboxEventType.ENROLLMENT_ADDED,
          aggregateType: AuditTarget.GROUP,
          aggregateId: groupId,
          payload: { groupId, studentId, enrollmentId: row.id },
        });
        return { changed: true, enrollment: toEnrollmentView(row, true) };
      });
    } catch (err) {
      // A concurrent request enrolled them first: the outcome is the same.
      if (isUniqueViolation(err, ONE_ACTIVE_ENROLLMENT)) {
        return { changed: false, enrollment: await this.activeEnrollment(groupId, studentId) };
      }
      throw err;
    }
  }

  /** Ends the enrolment; the student loses access to the group on their next request. */
  async removeEnrollment(
    groupId: string,
    studentId: string,
    reason: string | undefined,
    actor: GroupsActor,
  ): Promise<{ changed: boolean; enrollment: EnrollmentView }> {
    const result = await withTransaction(this.deps, async (tx) => {
      await lockGroup(tx, groupId);
      const active = await tx.enrollment.findFirst({
        where: { groupId, studentId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!active) {
        const last = await tx.enrollment.findFirst({
          where: { groupId, studentId },
          select: enrollmentSelect,
          orderBy: { enrolledAt: 'desc' },
        });
        if (!last) throw new NotFoundError('This student is not enrolled in this group.');
        return { changed: false, enrollment: toEnrollmentView(last, true) };
      }
      const row = await tx.enrollment.update({
        where: { id: active.id },
        data: {
          status: 'REMOVED',
          removedAt: this.now(),
          removedById: actor.userId,
          removalReason: reason ?? null,
        },
        select: enrollmentSelect,
      });
      await audit(tx, actor, AuditAction.ENROLLMENT_REMOVED, AuditTarget.ENROLLMENT, row.id, {
        before: { status: 'ACTIVE' },
        after: { status: 'REMOVED' },
        metadata: { groupId, studentId, ...(reason ? { reason } : {}) },
      });
      return { changed: true, enrollment: toEnrollmentView(row, true) };
    });
    if (result.changed) await this.deps.accessChanged?.(studentId);
    return result;
  }

  // Instructor assignments ------------------------------------------------------------------

  async assignInstructor(
    groupId: string,
    instructorId: string,
    actor: GroupsActor,
  ): Promise<{ changed: boolean; assignment: AssignmentView }> {
    try {
      return await withTransaction(this.deps, async (tx, ctx) => {
        await assertGroupOpen(tx, groupId, 'assign instructors');
        await assertPerson(tx, instructorId, 'INSTRUCTOR', {
          statuses: ['ACTIVE'],
          roleMessage: 'Only people with the instructor role can be assigned.',
          statusMessage: 'This account is not active, so it can’t be assigned.',
        });
        const existing = await tx.instructorAssignment.findFirst({
          where: { groupId, instructorId, status: 'ACTIVE' },
          select: assignmentSelect,
        });
        if (existing) return { changed: false, assignment: toAssignmentView(existing) };

        const row = await tx.instructorAssignment.create({
          data: { groupId, instructorId, assignedById: actor.userId, assignedAt: this.now() },
          select: assignmentSelect,
        });
        await audit(
          tx,
          actor,
          AuditAction.INSTRUCTOR_ASSIGNED,
          AuditTarget.INSTRUCTOR_ASSIGNMENT,
          row.id,
          { after: { groupId, instructorId } },
        );
        await this.deps.outbox.write(tx, ctx, {
          type: OutboxEventType.INSTRUCTOR_ASSIGNED,
          aggregateType: AuditTarget.GROUP,
          aggregateId: groupId,
          payload: { groupId, instructorId, assignmentId: row.id },
        });
        return { changed: true, assignment: toAssignmentView(row) };
      });
    } catch (err) {
      if (isUniqueViolation(err, ONE_ACTIVE_ASSIGNMENT)) {
        const row = await this.deps.db.instructorAssignment.findFirstOrThrow({
          where: { groupId, instructorId, status: 'ACTIVE' },
          select: assignmentSelect,
        });
        return { changed: false, assignment: toAssignmentView(row) };
      }
      throw err;
    }
  }

  async unassignInstructor(
    groupId: string,
    instructorId: string,
    actor: GroupsActor,
  ): Promise<{ changed: boolean; assignment: AssignmentView }> {
    const result = await withTransaction(this.deps, async (tx) => {
      await lockGroup(tx, groupId);
      const active = await tx.instructorAssignment.findFirst({
        where: { groupId, instructorId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!active) {
        const last = await tx.instructorAssignment.findFirst({
          where: { groupId, instructorId },
          select: assignmentSelect,
          orderBy: { assignedAt: 'desc' },
        });
        if (!last) throw new NotFoundError('This instructor is not assigned to this group.');
        return { changed: false, assignment: toAssignmentView(last) };
      }
      const row = await tx.instructorAssignment.update({
        where: { id: active.id },
        data: { status: 'REMOVED', removedAt: this.now(), removedById: actor.userId },
        select: assignmentSelect,
      });
      await audit(
        tx,
        actor,
        AuditAction.INSTRUCTOR_UNASSIGNED,
        AuditTarget.INSTRUCTOR_ASSIGNMENT,
        row.id,
        {
          before: { status: 'ACTIVE' },
          after: { status: 'REMOVED' },
          metadata: { groupId, instructorId },
        },
      );
      return { changed: true, assignment: toAssignmentView(row) };
    });
    if (result.changed) await this.deps.accessChanged?.(instructorId);
    return result;
  }

  // Helpers ---------------------------------------------------------------------------------

  private async withPhotos<T extends GroupSummaryView>(groups: T[]): Promise<T[]> {
    await this.deps.photos?.attach(groups.flatMap((group) => group.instructors));
    return groups;
  }

  /** The group as an admin sees it (after an admin's change). */
  private async adminGroupView(groupId: string): Promise<GroupDetailView> {
    const row = await this.deps.db.group.findUnique({
      where: { id: groupId },
      select: groupSelect,
    });
    if (!row) throw new NotFoundError('No group with this id.');
    const view = toGroupView(row);
    await this.withPhotos([view]);
    return { ...view, viewer: { canManage: true, canTeach: true } };
  }

  private async activeEnrollment(groupId: string, studentId: string): Promise<EnrollmentView> {
    const row = await this.deps.db.enrollment.findFirstOrThrow({
      where: { groupId, studentId, status: 'ACTIVE' },
      select: enrollmentSelect,
    });
    return toEnrollmentView(row, true);
  }
}

// Visibility ----------------------------------------------------------------------------------

const activeOnly = { status: 'ACTIVE' } as const satisfies Prisma.GroupWhereInput;

/** Shown on classes cancelled because their group was archived. */
export const GROUP_ARCHIVED_REASON = 'The group was archived.';

/**
 * Groups the caller may see. Admins see every group, archived ones included; everyone else
 * sees only active groups within their scope.
 */
function groupVisibility(auth: AuthContext): Prisma.GroupWhereInput {
  if (isAdmin(auth)) return {};
  return { AND: [visibleGroupsWhere(auth), activeOnly] };
}

/** The status filter. Non-admins only ever see active records. */
function statusWhere(
  auth: AuthContext,
  status: 'ACTIVE' | 'ARCHIVED' | 'ALL',
): { status?: GroupStatus } {
  if (!isAdmin(auth)) return { status: 'ACTIVE' };
  return status === 'ALL' ? {} : { status };
}

// Locks and checks ----------------------------------------------------------------------------

/**
 * Locks the group row so an archive and an enrolment can't cross: one waits for the other.
 */
async function lockGroup(tx: Tx, groupId: string): Promise<{ status: GroupStatus }> {
  const rows = await tx.$queryRaw<{ status: GroupStatus }[]>`
    SELECT status FROM groups WHERE id = ${groupId}::uuid FOR NO KEY UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundError('No group with this id.');
  return { status: row.status };
}

async function assertGroupOpen(tx: Tx, groupId: string, action: string): Promise<void> {
  const { status } = await lockGroup(tx, groupId);
  if (status === 'ARCHIVED') {
    throw new UnprocessableError(
      `This group is archived. Restore it to ${action}.`,
      ErrorCode.INVALID_STATE_TRANSITION,
    );
  }
}

async function assertPerson(
  tx: Tx,
  userId: string,
  role: 'STUDENT' | 'INSTRUCTOR',
  rules: {
    statuses: readonly ('ACTIVE' | 'PENDING_APPROVAL')[];
    roleMessage: string;
    statusMessage: string;
  },
): Promise<void> {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { status: true, roles: { select: { role: { select: { name: true } } } } },
  });
  if (!user) throw new NotFoundError('No account with this id.');
  if (!user.roles.some((entry) => entry.role.name === role)) {
    throw new UnprocessableError(rules.roleMessage);
  }
  if (!(rules.statuses as readonly string[]).includes(user.status)) {
    throw new UnprocessableError(rules.statusMessage, ErrorCode.UNPROCESSABLE, {
      status: user.status,
    });
  }
}

async function audit(
  tx: Tx,
  actor: GroupsActor,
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
