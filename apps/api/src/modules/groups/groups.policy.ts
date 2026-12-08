import type { Prisma } from '../../generated/prisma/client.js';
import { hasRole, isAdmin } from '../../middleware/authorize.js';
import type { AuthContext } from '../../shared/auth/auth-context.js';
import type { ScopeLookup } from '../../shared/auth/scope-lookup.js';

/**
 * Courses, groups, enrollments and instructor assignments (plan.md Phase 5).
 *
 * - Admins see and manage everything (D5).
 * - Instructors see the groups they hold an ACTIVE assignment for, and their students.
 * - Students see the groups they hold an ACTIVE enrollment in.
 * - Anyone else sees nothing. Callers must already have passed `requireActive()`.
 */

/** Create, edit or archive courses and groups; enrol students; assign instructors. */
export function canManageCourses(auth: AuthContext): boolean {
  return isAdmin(auth);
}

/** Teach the group: see its students, create and run its meetings. */
export async function canTeachGroup(
  auth: AuthContext,
  groupId: string,
  scope: ScopeLookup,
): Promise<boolean> {
  if (isAdmin(auth)) return true;
  if (!hasRole(auth, 'INSTRUCTOR')) return false;
  return scope.hasActiveAssignment(auth.userId, groupId);
}

/** See the group's details. */
export async function canViewGroup(
  auth: AuthContext,
  groupId: string,
  scope: ScopeLookup,
): Promise<boolean> {
  if (await canTeachGroup(auth, groupId, scope)) return true;
  if (!hasRole(auth, 'STUDENT')) return false;
  return scope.hasActiveEnrollment(auth.userId, groupId);
}

/** Enrollment lists contain other students' names: teachers and admins only. */
export const canListGroupEnrollments = canTeachGroup;

/**
 * The Prisma filter for "groups this caller may see". Use it as the `where` of list queries
 * (with `findPage`), so the authorisation filter is applied before pagination (API_DESIGN §5).
 */
export function visibleGroupsWhere(auth: AuthContext): Prisma.GroupWhereInput {
  if (isAdmin(auth)) return {};
  const visible: Prisma.GroupWhereInput[] = [];
  if (hasRole(auth, 'INSTRUCTOR')) {
    visible.push({ assignments: { some: { instructorId: auth.userId, status: 'ACTIVE' } } });
  }
  if (hasRole(auth, 'STUDENT')) {
    visible.push({ enrollments: { some: { studentId: auth.userId, status: 'ACTIVE' } } });
  }
  // No qualifying role: match nothing (deny by default).
  return visible.length > 0 ? { OR: visible } : { id: { in: [] } };
}

/** Courses are visible when at least one of their groups is. */
export function visibleCoursesWhere(auth: AuthContext): Prisma.CourseWhereInput {
  if (isAdmin(auth)) return {};
  return { groups: { some: visibleGroupsWhere(auth) } };
}
