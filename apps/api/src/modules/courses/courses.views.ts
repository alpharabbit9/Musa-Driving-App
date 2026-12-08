import type { CourseStatus, Prisma } from '../../generated/prisma/client.js';

/**
 * What callers see of courses, groups, enrolments and assignments, and the Prisma selects
 * that load exactly that. Phone numbers appear only in admins' enrolment lists.
 */

interface PersonRef {
  id: string;
  name: string | null;
}

const personRef = { select: { id: true, name: true } } as const;

export interface CourseView {
  id: string;
  name: string;
  description: string | null;
  status: CourseStatus;
  archivedAt: Date | null;
  createdAt: Date;
  activeGroupCount: number;
}

export interface GroupSummaryView {
  id: string;
  name: string;
  description: string | null;
  status: CourseStatus;
  archivedAt: Date | null;
  createdAt: Date;
  course: { id: string; name: string; status: CourseStatus };
  studentCount: number;
  instructors: PersonRef[];
}

export interface GroupDetailView extends GroupSummaryView {
  viewer: { canManage: boolean; canTeach: boolean };
}

export interface CourseDetailView extends CourseView {
  groups: GroupSummaryView[];
}

export interface EnrollmentView {
  id: string;
  student: { id: string; name: string | null; phoneE164: string | null };
  status: 'ACTIVE' | 'REMOVED';
  enrolledAt: Date;
  enrolledBy: PersonRef | null;
  removedAt: Date | null;
  removedBy: PersonRef | null;
  removalReason: string | null;
}

export interface AssignmentView {
  id: string;
  instructor: PersonRef;
  status: 'ACTIVE' | 'REMOVED';
  assignedAt: Date;
  assignedBy: PersonRef | null;
  removedAt: Date | null;
  removedBy: PersonRef | null;
}

/** `activeGroups` is the caller's visibility filter for the group count. */
export function courseSelect(activeGroups: Prisma.GroupWhereInput) {
  return {
    id: true,
    name: true,
    description: true,
    status: true,
    archivedAt: true,
    createdAt: true,
    _count: { select: { groups: { where: { ...activeGroups, status: 'ACTIVE' } } } },
  } as const satisfies Prisma.CourseSelect;
}

type CourseRow = Prisma.CourseGetPayload<{ select: ReturnType<typeof courseSelect> }>;

export function toCourseView(row: CourseRow): CourseView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    activeGroupCount: row._count.groups,
  };
}

export const groupSelect = {
  id: true,
  name: true,
  description: true,
  status: true,
  archivedAt: true,
  createdAt: true,
  course: { select: { id: true, name: true, status: true } },
  _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } },
  assignments: {
    where: { status: 'ACTIVE' },
    select: { instructor: personRef },
    orderBy: { assignedAt: 'asc' },
  },
} as const satisfies Prisma.GroupSelect;

type GroupRow = Prisma.GroupGetPayload<{ select: typeof groupSelect }>;

export function toGroupView(row: GroupRow): GroupSummaryView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    course: row.course,
    studentCount: row._count.enrollments,
    instructors: row.assignments.map((entry) => entry.instructor),
  };
}

export const enrollmentSelect = {
  id: true,
  status: true,
  enrolledAt: true,
  removedAt: true,
  removalReason: true,
  enrolledBy: personRef,
  removedBy: personRef,
  student: { select: { id: true, name: true, phoneE164: true } },
} as const satisfies Prisma.EnrollmentSelect;

type EnrollmentRow = Prisma.EnrollmentGetPayload<{ select: typeof enrollmentSelect }>;

export function toEnrollmentView(row: EnrollmentRow, showPhone: boolean): EnrollmentView {
  return {
    id: row.id,
    student: {
      id: row.student.id,
      name: row.student.name,
      phoneE164: showPhone ? row.student.phoneE164 : null,
    },
    status: row.status,
    enrolledAt: row.enrolledAt,
    enrolledBy: row.enrolledBy,
    removedAt: row.removedAt,
    removedBy: row.removedBy,
    removalReason: row.removalReason,
  };
}

export const assignmentSelect = {
  id: true,
  status: true,
  assignedAt: true,
  removedAt: true,
  assignedBy: personRef,
  removedBy: personRef,
  instructor: personRef,
} as const satisfies Prisma.InstructorAssignmentSelect;

type AssignmentRow = Prisma.InstructorAssignmentGetPayload<{ select: typeof assignmentSelect }>;

export function toAssignmentView(row: AssignmentRow): AssignmentView {
  return {
    id: row.id,
    instructor: row.instructor,
    status: row.status,
    assignedAt: row.assignedAt,
    assignedBy: row.assignedBy,
    removedAt: row.removedAt,
    removedBy: row.removedBy,
  };
}
