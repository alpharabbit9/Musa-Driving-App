import type { CourseStatus, Prisma } from '../../generated/prisma/client.js';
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
  visibleCoursesWhere,
  visibleGroupsWhere,
} from '../groups/groups.policy.js';
import type {
  CoursesQuery,
  CreateCourseBody,
  CreateGroupBody,
  EnrollmentsQuery,
  GroupsQuery,
  UpdateCourseBody,
  UpdateGroupBody,
} from './courses.schemas.js';
import {
  assignmentSelect,
  courseSelect,
  enrollmentSelect,
  groupSelect,
  toAssignmentView,
  toCourseView,
  toEnrollmentView,
  toGroupView,
  type AssignmentView,
  type CourseDetailView,
  type CourseView,
  type EnrollmentView,
  type GroupDetailView,
  type GroupSummaryView,
} from './courses.views.js';

/**
 * Courses, groups, enrolments and instructor assignments (plan.md Phase 5).
 *
 * Visibility (groups.policy.ts): admins see everything, including archived records;
 * instructors see the active groups they are assigned to, and their students; students see the
 * active groups they are enrolled in. Reads of a record outside the caller's scope answer 404,
 * so its existence is not revealed.
 *
 * Writes are admin-only (the router checks the role) and run in a transaction with an audit
 * row. Courses and groups are archived, never deleted; enrolments and assignments are ended
 * (status REMOVED), never deleted, so history is kept. Repeating a change is a no-op that
 * answers `changed: false`, and the partial unique indexes stop two concurrent requests from
 * creating duplicate active rows.
 */

/** The signed-in admin making a change. */
export interface CoursesActor {
  userId: string;
  requestId?: string;
}

export interface CoursesDeps {
  db: Database;
  logger: AppLogger;
  outbox: OutboxWriter;
  scope?: ScopeLookup;
  now?: () => Date;
}

const ONE_ACTIVE_ENROLLMENT = 'enrollments_one_active_uq';
const ONE_ACTIVE_ASSIGNMENT = 'instructor_assignments_one_active_uq';

const byName = [{ name: 'asc' }, { id: 'asc' }] as const;

export class CoursesService {
  private readonly now: () => Date;
  private readonly scope: ScopeLookup;

  constructor(private readonly deps: CoursesDeps) {
    this.now = deps.now ?? (() => new Date());
    this.scope = deps.scope ?? new PrismaScopeLookup(deps.db);
  }

  // Courses: reading ------------------------------------------------------------------------

  async listCourses(auth: AuthContext, query: CoursesQuery): Promise<Page<CourseView>> {
    const where: Prisma.CourseWhereInput = {
      ...visibleCoursesWhere(auth),
      ...statusWhere(auth, query.status),
      ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
    };
    const select = courseSelect(groupVisibility(auth));
    return findPage(query, where, {
      count: (w) => this.deps.db.course.count({ where: w }),
      find: async (w, skip, take) =>
        (
          await this.deps.db.course.findMany({ where: w, select, orderBy: [...byName], skip, take })
        ).map(toCourseView),
    });
  }

  async getCourse(auth: AuthContext, courseId: string): Promise<CourseDetailView> {
    const visible = groupVisibility(auth);
    const course = await this.deps.db.course.findFirst({
      where: { id: courseId, ...visibleCoursesWhere(auth), ...statusWhere(auth, 'ALL') },
      select: courseSelect(visible),
    });
    if (!course) throw new NotFoundError('No course with this id.');
    const groups = await this.deps.db.group.findMany({
      where: { courseId, ...visible },
      select: groupSelect,
      orderBy: [{ status: 'asc' }, ...byName],
    });
    return { ...toCourseView(course), groups: groups.map(toGroupView) };
  }

  // Courses: changes ------------------------------------------------------------------------

  async createCourse(input: CreateCourseBody, actor: CoursesActor): Promise<CourseView> {
    const id = await withTransaction(this.deps, async (tx) => {
      const course = await tx.course.create({
        data: {
          name: input.name,
          description: input.description ?? null,
          createdById: actor.userId,
          createdAt: this.now(),
        },
        select: { id: true },
      });
      await audit(tx, actor, AuditAction.COURSE_CREATED, AuditTarget.COURSE, course.id, {
        after: { name: input.name, description: input.description ?? null },
      });
      return course.id;
    });
    return this.courseView(id);
  }

  async updateCourse(
    courseId: string,
    changes: UpdateCourseBody,
    actor: CoursesActor,
  ): Promise<CourseView> {
    await withTransaction(this.deps, async (tx) => {
      await lockCourse(tx, courseId);
      const before = await tx.course.findUniqueOrThrow({
        where: { id: courseId },
        select: { name: true, description: true },
      });
      const after = {
        name: changes.name ?? before.name,
        description: changes.description === undefined ? before.description : changes.description,
      };
      const diff = changedFields(before, after, ['name', 'description']);
      if (Object.keys(diff.after).length === 0) return;
      await tx.course.update({ where: { id: courseId }, data: diff.after });
      await audit(tx, actor, AuditAction.COURSE_UPDATED, AuditTarget.COURSE, courseId, diff);
    });
    return this.courseView(courseId);
  }

  /** Archives the course and every active group in it, in one transaction. */
  async archiveCourse(
    courseId: string,
    actor: CoursesActor,
  ): Promise<{ changed: boolean; course: CourseView }> {
    const changed = await withTransaction(this.deps, async (tx) => {
      const status = await lockCourse(tx, courseId);
      if (status === 'ARCHIVED') return false;
      const now = this.now();
      const groups = await tx.group.findMany({
        where: { courseId, status: 'ACTIVE' },
        select: { id: true },
      });
      await tx.group.updateMany({
        where: { courseId, status: 'ACTIVE' },
        data: { status: 'ARCHIVED', archivedAt: now },
      });
      await tx.course.update({
        where: { id: courseId },
        data: { status: 'ARCHIVED', archivedAt: now },
      });
      await audit(tx, actor, AuditAction.COURSE_ARCHIVED, AuditTarget.COURSE, courseId, {
        before: { status: 'ACTIVE' },
        after: { status: 'ARCHIVED' },
        metadata: { archivedGroupIds: groups.map((group) => group.id) },
      });
      return true;
    });
    return { changed, course: await this.courseView(courseId) };
  }

  /** Restores the course only; its groups are restored one by one, as needed. */
  async restoreCourse(
    courseId: string,
    actor: CoursesActor,
  ): Promise<{ changed: boolean; course: CourseView }> {
    const changed = await withTransaction(this.deps, async (tx) => {
      const status = await lockCourse(tx, courseId);
      if (status === 'ACTIVE') return false;
      await tx.course.update({
        where: { id: courseId },
        data: { status: 'ACTIVE', archivedAt: null },
      });
      await audit(tx, actor, AuditAction.COURSE_RESTORED, AuditTarget.COURSE, courseId, {
        before: { status: 'ARCHIVED' },
        after: { status: 'ACTIVE' },
      });
      return true;
    });
    return { changed, course: await this.courseView(courseId) };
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
        query.courseId ? { courseId: query.courseId } : {},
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
        (
          await this.deps.db.group.findMany({
            where: w,
            select: groupSelect,
            orderBy: [{ course: { name: 'asc' } }, ...byName],
            skip,
            take,
          })
        ).map(toGroupView),
    });
  }

  async getGroup(auth: AuthContext, groupId: string): Promise<GroupDetailView> {
    assertAllowed(await canViewGroup(auth, groupId, this.scope), { conceal: true });
    const row = await this.deps.db.group.findFirst({
      where: { id: groupId, ...groupVisibility(auth) },
      select: groupSelect,
    });
    if (!row) throw new NotFoundError('No group with this id.');
    return {
      ...toGroupView(row),
      viewer: {
        canManage: isAdmin(auth),
        canTeach: await canTeachGroup(auth, groupId, this.scope),
      },
    };
  }

  /** The student's own groups (`GET /users/me/groups`), A to Z by course then group. */
  async myGroups(auth: AuthContext): Promise<GroupSummaryView[]> {
    if (!hasRole(auth, 'STUDENT')) return [];
    const rows = await this.deps.db.group.findMany({
      where: {
        ...activeOnly,
        enrollments: { some: { studentId: auth.userId, status: 'ACTIVE' } },
      },
      select: groupSelect,
      orderBy: [{ course: { name: 'asc' } }, ...byName],
      take: 100,
    });
    return rows.map(toGroupView);
  }

  /** The groups an instructor teaches (`GET /instructor/groups`). */
  async teachingGroups(auth: AuthContext): Promise<GroupSummaryView[]> {
    const rows = await this.deps.db.group.findMany({
      where: {
        ...activeOnly,
        assignments: { some: { instructorId: auth.userId, status: 'ACTIVE' } },
      },
      select: groupSelect,
      orderBy: [{ course: { name: 'asc' } }, ...byName],
      take: 100,
    });
    return rows.map(toGroupView);
  }

  // Groups: changes -------------------------------------------------------------------------

  async createGroup(input: CreateGroupBody, actor: CoursesActor): Promise<GroupDetailView> {
    const id = await withTransaction(this.deps, async (tx) => {
      const courseStatus = await lockCourse(tx, input.courseId, { forShare: true });
      if (courseStatus === 'ARCHIVED') {
        throw new UnprocessableError(
          'This course is archived. Restore it before adding groups.',
          ErrorCode.INVALID_STATE_TRANSITION,
        );
      }
      const group = await tx.group.create({
        data: {
          courseId: input.courseId,
          name: input.name,
          description: input.description ?? null,
          createdById: actor.userId,
          createdAt: this.now(),
        },
        select: { id: true },
      });
      await audit(tx, actor, AuditAction.GROUP_CREATED, AuditTarget.GROUP, group.id, {
        after: { courseId: input.courseId, name: input.name },
      });
      return group.id;
    });
    return this.adminGroupView(id);
  }

  async updateGroup(
    groupId: string,
    changes: UpdateGroupBody,
    actor: CoursesActor,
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
   */
  async archiveGroup(
    groupId: string,
    actor: CoursesActor,
  ): Promise<{ changed: boolean; group: GroupDetailView }> {
    const changed = await withTransaction(this.deps, async (tx) => {
      const { status } = await lockGroup(tx, groupId);
      if (status === 'ARCHIVED') return false;
      await tx.group.update({
        where: { id: groupId },
        data: { status: 'ARCHIVED', archivedAt: this.now() },
      });
      await audit(tx, actor, AuditAction.GROUP_ARCHIVED, AuditTarget.GROUP, groupId, {
        before: { status: 'ACTIVE' },
        after: { status: 'ARCHIVED' },
      });
      return true;
    });
    return { changed, group: await this.adminGroupView(groupId) };
  }

  async restoreGroup(
    groupId: string,
    actor: CoursesActor,
  ): Promise<{ changed: boolean; group: GroupDetailView }> {
    const changed = await withTransaction(this.deps, async (tx) => {
      const { status, courseStatus } = await lockGroup(tx, groupId);
      if (status === 'ACTIVE') return false;
      if (courseStatus === 'ARCHIVED') {
        throw new UnprocessableError(
          'The course is archived. Restore the course first.',
          ErrorCode.INVALID_STATE_TRANSITION,
        );
      }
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
      find: async (w, skip, take) =>
        (
          await this.deps.db.enrollment.findMany({
            where: w,
            select: enrollmentSelect,
            orderBy: [{ status: 'asc' }, { student: { name: 'asc' } }, { id: 'asc' }],
            skip,
            take,
          })
        ).map((row) => toEnrollmentView(row, showPhone)),
    });
  }

  async enrol(
    groupId: string,
    studentId: string,
    actor: CoursesActor,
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
    actor: CoursesActor,
  ): Promise<{ changed: boolean; enrollment: EnrollmentView }> {
    return withTransaction(this.deps, async (tx) => {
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
  }

  // Instructor assignments ------------------------------------------------------------------

  async assignInstructor(
    groupId: string,
    instructorId: string,
    actor: CoursesActor,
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
    actor: CoursesActor,
  ): Promise<{ changed: boolean; assignment: AssignmentView }> {
    return withTransaction(this.deps, async (tx) => {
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
  }

  // Helpers ---------------------------------------------------------------------------------

  private async courseView(courseId: string): Promise<CourseView> {
    const row = await this.deps.db.course.findUnique({
      where: { id: courseId },
      select: courseSelect({}),
    });
    if (!row) throw new NotFoundError('No course with this id.');
    return toCourseView(row);
  }

  /** The group as an admin sees it (after an admin's change). */
  private async adminGroupView(groupId: string): Promise<GroupDetailView> {
    const row = await this.deps.db.group.findUnique({
      where: { id: groupId },
      select: groupSelect,
    });
    if (!row) throw new NotFoundError('No group with this id.');
    return { ...toGroupView(row), viewer: { canManage: true, canTeach: true } };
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

const activeOnly = {
  status: 'ACTIVE',
  course: { status: 'ACTIVE' },
} as const satisfies Prisma.GroupWhereInput;

/**
 * Groups the caller may see. Admins see every group, archived ones included; everyone else
 * sees only active groups (in active courses) within their scope.
 */
function groupVisibility(auth: AuthContext): Prisma.GroupWhereInput {
  if (isAdmin(auth)) return {};
  return { AND: [visibleGroupsWhere(auth), activeOnly] };
}

/** The status filter. Non-admins only ever see active records. */
function statusWhere(
  auth: AuthContext,
  status: 'ACTIVE' | 'ARCHIVED' | 'ALL',
): { status?: CourseStatus } {
  if (!isAdmin(auth)) return { status: 'ACTIVE' };
  return status === 'ALL' ? {} : { status };
}

// Locks and checks ----------------------------------------------------------------------------

async function lockCourse(
  tx: Tx,
  courseId: string,
  options: { forShare?: boolean } = {},
): Promise<CourseStatus> {
  const rows = options.forShare
    ? await tx.$queryRaw<{ status: CourseStatus }[]>`
        SELECT status FROM courses WHERE id = ${courseId}::uuid FOR SHARE`
    : await tx.$queryRaw<{ status: CourseStatus }[]>`
        SELECT status FROM courses WHERE id = ${courseId}::uuid FOR NO KEY UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundError('No course with this id.');
  return row.status;
}

/**
 * Locks the group row so an archive and an enrolment can't cross: one waits for the other.
 */
async function lockGroup(
  tx: Tx,
  groupId: string,
): Promise<{ status: CourseStatus; courseStatus: CourseStatus }> {
  const rows = await tx.$queryRaw<{ status: CourseStatus; course_status: CourseStatus }[]>`
    SELECT g.status, c.status AS course_status
    FROM groups g JOIN courses c ON c.id = g.course_id
    WHERE g.id = ${groupId}::uuid
    FOR NO KEY UPDATE OF g`;
  const row = rows[0];
  if (!row) throw new NotFoundError('No group with this id.');
  return { status: row.status, courseStatus: row.course_status };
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
  actor: CoursesActor,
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
