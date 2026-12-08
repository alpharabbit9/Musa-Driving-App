import { z } from 'zod';
import { pageQuerySchema } from '../../shared/http/pagination.js';
import { isoDateTime } from '../auth/auth.schemas.js';
import { PersonRefSchema } from '../admin/admin.schemas.js';

/**
 * Request and response shapes for courses, groups, enrolments and instructor assignments
 * (plan.md Phase 5). The same schemas validate requests and generate the OpenAPI contract
 * (courses.openapi.ts).
 */

// Path parameters ---------------------------------------------------------------------------

export const courseIdParams = z.object({ courseId: z.uuid() });
export const groupIdParams = z.object({ groupId: z.uuid() });
export const enrollmentParams = z.object({ groupId: z.uuid(), studentId: z.uuid() });
export const assignmentParams = z.object({ groupId: z.uuid(), instructorId: z.uuid() });

// Query strings -----------------------------------------------------------------------------

const statusFilter = z.enum(['ACTIVE', 'ARCHIVED', 'ALL']).default('ACTIVE').meta({
  description: 'Archived records are listed for admins only; others always get ACTIVE.',
});

const search = z.string().trim().max(100).optional().meta({
  description: 'Part of the name, any case.',
  example: 'theory',
});

export const coursesQuery = pageQuerySchema.extend({ status: statusFilter, q: search });

export const groupsQuery = pageQuerySchema.extend({
  status: statusFilter,
  q: search,
  courseId: z.uuid().optional(),
  studentId: z.uuid().optional().meta({
    description: 'Admins only: groups this student is actively enrolled in.',
  }),
  instructorId: z.uuid().optional().meta({
    description: 'Admins only: groups this instructor is actively assigned to.',
  }),
});

export const enrollmentsQuery = pageQuerySchema.extend({
  status: z.enum(['ACTIVE', 'ALL']).default('ACTIVE').meta({
    description: 'ALL includes removed enrolments (history).',
  }),
});

// Request bodies ----------------------------------------------------------------------------

const nameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'Use 2 characters or more.').max(120, 'Use 120 characters or fewer.'));

const descriptionSchema = z
  .string()
  .trim()
  .max(2000, 'Use 2,000 characters or fewer.')
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .meta({ description: 'Optional. An empty string or null clears it.' });

export const createCourseBody = z
  .strictObject({
    name: nameSchema.meta({ example: 'Car theory test' }),
    description: descriptionSchema.optional(),
  })
  .meta({ id: 'CreateCourse' });

export const updateCourseBody = z
  .strictObject({ name: nameSchema.optional(), description: descriptionSchema.optional() })
  .refine((body) => body.name !== undefined || body.description !== undefined, {
    error: 'Change the name, the description, or both.',
  })
  .meta({ id: 'UpdateCourse' });

export const createGroupBody = z
  .strictObject({
    courseId: z.uuid(),
    name: nameSchema.meta({ example: 'Weekday evenings' }),
    description: descriptionSchema.optional(),
  })
  .meta({ id: 'CreateGroup' });

export const updateGroupBody = z
  .strictObject({ name: nameSchema.optional(), description: descriptionSchema.optional() })
  .refine((body) => body.name !== undefined || body.description !== undefined, {
    error: 'Change the name, the description, or both.',
  })
  .meta({ id: 'UpdateGroup' });

export const enrolBody = z.strictObject({ studentId: z.uuid() }).meta({ id: 'EnrolStudent' });

export const removeEnrollmentBody = z
  .strictObject({
    reason: z
      .string()
      .trim()
      .min(3, 'Give a short reason (3 characters or more).')
      .max(500, 'Use 500 characters or fewer.')
      .optional(),
  })
  .meta({ id: 'RemoveEnrollment' });

export const assignBody = z
  .strictObject({ instructorId: z.uuid() })
  .meta({ id: 'AssignInstructor' });

// Responses ---------------------------------------------------------------------------------

export const CourseStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']).meta({ id: 'CourseStatus' });

export const CourseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    status: CourseStatusSchema,
    archivedAt: isoDateTime.nullable(),
    createdAt: isoDateTime,
    activeGroupCount: z.number().int().min(0).meta({
      description: 'Active groups in the course that the caller can see.',
    }),
  })
  .meta({ id: 'Course' });

export const GroupSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    status: CourseStatusSchema,
    archivedAt: isoDateTime.nullable(),
    createdAt: isoDateTime,
    course: z.object({ id: z.uuid(), name: z.string(), status: CourseStatusSchema }),
    studentCount: z.number().int().min(0).meta({ description: 'Active enrolments.' }),
    instructors: z.array(PersonRefSchema).meta({ description: 'Actively assigned instructors.' }),
  })
  .meta({ id: 'GroupSummary' });

export const GroupDetailSchema = GroupSummarySchema.extend({
  viewer: z
    .object({
      canManage: z.boolean().meta({ description: 'Admin: edit, archive, enrol and assign.' }),
      canTeach: z.boolean().meta({ description: 'Admin or assigned instructor.' }),
    })
    .meta({ description: 'What the caller may do, so the app shows the right controls.' }),
}).meta({ id: 'GroupDetail' });

export const CourseDetailSchema = CourseSchema.extend({
  groups: z.array(GroupSummarySchema).meta({
    description:
      'Groups the caller can see, A to Z. Admins also get archived groups; others only active.',
  }),
}).meta({ id: 'CourseDetail' });

export const EnrollmentSchema = z
  .object({
    id: z.uuid(),
    student: z.object({
      id: z.uuid(),
      name: z.string().nullable(),
      phoneE164: z.string().nullable().meta({ description: 'Admins only; null for instructors.' }),
    }),
    status: z.enum(['ACTIVE', 'REMOVED']),
    enrolledAt: isoDateTime,
    enrolledBy: PersonRefSchema.nullable(),
    removedAt: isoDateTime.nullable(),
    removedBy: PersonRefSchema.nullable(),
    removalReason: z.string().nullable(),
  })
  .meta({ id: 'Enrollment' });

export const EnrollmentActionSchema = z
  .object({
    changed: z.boolean().meta({
      description: 'False when the student was already in that state (no side effects).',
    }),
    enrollment: EnrollmentSchema,
  })
  .meta({ id: 'EnrollmentActionResult' });

export const AssignmentSchema = z
  .object({
    id: z.uuid(),
    instructor: PersonRefSchema,
    status: z.enum(['ACTIVE', 'REMOVED']),
    assignedAt: isoDateTime,
    assignedBy: PersonRefSchema.nullable(),
    removedAt: isoDateTime.nullable(),
    removedBy: PersonRefSchema.nullable(),
  })
  .meta({ id: 'InstructorAssignment' });

export const AssignmentActionSchema = z
  .object({ changed: z.boolean(), assignment: AssignmentSchema })
  .meta({ id: 'AssignmentActionResult' });

export const CourseActionSchema = z
  .object({ changed: z.boolean(), course: CourseSchema })
  .meta({ id: 'CourseActionResult' });

export const GroupActionSchema = z
  .object({ changed: z.boolean(), group: GroupDetailSchema })
  .meta({ id: 'GroupActionResult' });

export type CoursesQuery = z.infer<typeof coursesQuery>;
export type GroupsQuery = z.infer<typeof groupsQuery>;
export type EnrollmentsQuery = z.infer<typeof enrollmentsQuery>;
export type CreateCourseBody = z.infer<typeof createCourseBody>;
export type UpdateCourseBody = z.infer<typeof updateCourseBody>;
export type CreateGroupBody = z.infer<typeof createGroupBody>;
export type UpdateGroupBody = z.infer<typeof updateGroupBody>;
