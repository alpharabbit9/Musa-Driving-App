import type { GroupStatus, Prisma } from '../../generated/prisma/client.js';
import { withoutPhoto, type PersonWithPhoto } from '../users/profile-photo.service.js';

/**
 * What callers see of groups, enrolments and assignments, and the Prisma selects
 * that load exactly that. Phone numbers appear only in admins' enrolment lists.
 */

interface PersonRef {
  id: string;
  name: string | null;
}

const personRef = { select: { id: true, name: true } } as const;

export interface GroupSummaryView {
  id: string;
  name: string;
  description: string | null;
  status: GroupStatus;
  archivedAt: Date | null;
  createdAt: Date;
  studentCount: number;
  instructors: PersonWithPhoto[];
}

export interface GroupDetailView extends GroupSummaryView {
  viewer: { canManage: boolean; canTeach: boolean };
}

export interface EnrollmentView {
  id: string;
  student: PersonWithPhoto & { phoneE164: string | null };
  status: 'ACTIVE' | 'REMOVED';
  enrolledAt: Date;
  enrolledBy: PersonRef | null;
  removedAt: Date | null;
  removedBy: PersonRef | null;
  removalReason: string | null;
}

export interface AssignmentView {
  id: string;
  instructor: PersonWithPhoto;
  status: 'ACTIVE' | 'REMOVED';
  assignedAt: Date;
  assignedBy: PersonRef | null;
  removedAt: Date | null;
  removedBy: PersonRef | null;
}

export const groupSelect = {
  id: true,
  name: true,
  description: true,
  status: true,
  archivedAt: true,
  createdAt: true,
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
    studentCount: row._count.enrollments,
    instructors: row.assignments.map((entry) => withoutPhoto(entry.instructor)),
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
      photoUrl: null,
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
    instructor: withoutPhoto(row.instructor),
    status: row.status,
    assignedAt: row.assignedAt,
    assignedBy: row.assignedBy,
    removedAt: row.removedAt,
    removedBy: row.removedBy,
  };
}
