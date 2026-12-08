import type {
  AccountStatus,
  AssignmentStatus,
  EnrollmentStatus,
  RoleName,
} from '../../src/generated/prisma/client.js';
import type { Database } from '../../src/infrastructure/database/prisma.js';

/**
 * Sample data for local development and tests ONLY (plan.md Phase 2). Never run against
 * staging or production: prisma/seed.ts refuses to.
 *
 * - Phone numbers are Ofcom's drama range (+44 7700 900xxx): realistic, never a real person.
 * - IDs are fixed, so re-running updates the same rows instead of duplicating them, and testers
 *   can refer to the same records across machines.
 * - Meetings and join codes are added to the seed in Phase 6.
 */

/** Fixed, readable UUIDs: 5eed0000-0000-4000-8000-<kind><n>. */
function seedId(kind: number, n: number): string {
  return `5eed0000-0000-4000-8000-${kind.toString().padStart(4, '0')}${n.toString().padStart(8, '0')}`;
}

interface SeedUser {
  key: string;
  name: string;
  phone: string;
  status: AccountStatus;
  roles: RoleName[];
  statusReason?: string;
}

export const SEED_USERS: readonly SeedUser[] = [
  { key: 'admin', name: 'Alex Morgan', phone: '+447700900001', status: 'ACTIVE', roles: ['ADMIN'] },
  {
    key: 'instructorDaniel',
    name: 'Daniel Hughes',
    phone: '+447700900011',
    status: 'ACTIVE',
    roles: ['INSTRUCTOR'],
  },
  {
    key: 'instructorPriya',
    name: 'Priya Shah',
    phone: '+447700900012',
    status: 'ACTIVE',
    roles: ['INSTRUCTOR'],
  },
  {
    key: 'studentOliver',
    name: 'Oliver Bennett',
    phone: '+447700900101',
    status: 'ACTIVE',
    roles: ['STUDENT'],
  },
  {
    key: 'studentSophie',
    name: 'Sophie Clarke',
    phone: '+447700900102',
    status: 'ACTIVE',
    roles: ['STUDENT'],
  },
  {
    key: 'studentMohammed',
    name: 'Mohammed Ali',
    phone: '+447700900103',
    status: 'ACTIVE',
    roles: ['STUDENT'],
  },
  {
    key: 'studentChloe',
    name: 'Chloe Evans',
    phone: '+447700900104',
    status: 'ACTIVE',
    roles: ['STUDENT'],
  },
  {
    key: 'studentHarry',
    name: 'Harry Wilson',
    phone: '+447700900105',
    status: 'ACTIVE',
    roles: ['STUDENT'],
  },
  {
    key: 'studentAisha',
    name: 'Aisha Begum',
    phone: '+447700900106',
    status: 'ACTIVE',
    roles: ['STUDENT'],
  },
  {
    key: 'pendingJack',
    name: 'Jack Thompson',
    phone: '+447700900201',
    status: 'PENDING_APPROVAL',
    roles: ['STUDENT'],
  },
  {
    key: 'pendingEmily',
    name: 'Emily Davies',
    phone: '+447700900202',
    status: 'PENDING_APPROVAL',
    roles: ['STUDENT'],
  },
  {
    key: 'suspendedLiam',
    name: 'Liam Murphy',
    phone: '+447700900301',
    status: 'SUSPENDED',
    roles: ['STUDENT'],
    statusReason: 'Repeatedly shared the class join code outside the group.',
  },
  {
    key: 'rejectedGrace',
    name: 'Grace Robinson',
    phone: '+447700900302',
    status: 'REJECTED',
    roles: ['STUDENT'],
    statusReason: 'Not a registered pupil of the school.',
  },
];

const COURSES = [
  {
    key: 'car',
    name: 'Car Theory Test Preparation',
    description: 'Highway Code, road signs and hazard perception for the DVSA car theory test.',
    status: 'ACTIVE' as const,
  },
  {
    key: 'motorcycle',
    name: 'Motorcycle Theory Test',
    description: 'Theory and hazard perception for the DVSA motorcycle theory test.',
    status: 'ACTIVE' as const,
  },
  {
    key: 'hazard2025',
    name: 'Hazard Perception Workshop (2025)',
    description: 'Last year’s intensive workshop, kept for its history.',
    status: 'ARCHIVED' as const,
  },
];

const GROUPS = [
  {
    key: 'carWeekday',
    course: 'car',
    name: 'Weekday Evenings – Group A',
    description: 'Tuesdays and Thursdays, 18:30–20:00',
  },
  {
    key: 'carSaturday',
    course: 'car',
    name: 'Saturday Mornings – Group B',
    description: 'Saturdays, 10:00–12:00',
  },
  {
    key: 'motorcycleSunday',
    course: 'motorcycle',
    name: 'Sunday Group',
    description: 'Sundays, 11:00–12:30',
  },
] as const;

const ENROLLMENTS: { key: string; student: string; group: string; status: EnrollmentStatus }[] = [
  { key: 'e1', student: 'studentOliver', group: 'carWeekday', status: 'ACTIVE' },
  { key: 'e2', student: 'studentSophie', group: 'carWeekday', status: 'ACTIVE' },
  { key: 'e3', student: 'studentMohammed', group: 'carWeekday', status: 'ACTIVE' },
  { key: 'e4', student: 'studentChloe', group: 'carSaturday', status: 'ACTIVE' },
  { key: 'e5', student: 'studentHarry', group: 'carSaturday', status: 'ACTIVE' },
  // A student in two groups (plan.md A3).
  { key: 'e6', student: 'studentOliver', group: 'carSaturday', status: 'ACTIVE' },
  { key: 'e7', student: 'studentAisha', group: 'motorcycleSunday', status: 'ACTIVE' },
  // History: removed enrollments are kept, not deleted.
  { key: 'e8', student: 'studentHarry', group: 'carWeekday', status: 'REMOVED' },
  { key: 'e9', student: 'suspendedLiam', group: 'carWeekday', status: 'ACTIVE' },
];

const ASSIGNMENTS: { key: string; instructor: string; group: string; status: AssignmentStatus }[] =
  [
    { key: 'a1', instructor: 'instructorDaniel', group: 'carWeekday', status: 'ACTIVE' },
    { key: 'a2', instructor: 'instructorDaniel', group: 'carSaturday', status: 'ACTIVE' },
    { key: 'a3', instructor: 'instructorPriya', group: 'motorcycleSunday', status: 'ACTIVE' },
    { key: 'a4', instructor: 'instructorPriya', group: 'carSaturday', status: 'REMOVED' },
  ];

export interface SeedSummary {
  users: number;
  courses: number;
  groups: number;
  enrollments: number;
  assignments: number;
}

/** Fixed IDs, exported so tests can refer to seeded records. */
export const seedIds = {
  user: (key: string) => seedId(1, SEED_USERS.findIndex((user) => user.key === key) + 1),
  course: (key: string) => seedId(2, COURSES.findIndex((course) => course.key === key) + 1),
  group: (key: string) => seedId(3, GROUPS.findIndex((group) => group.key === key) + 1),
};

export async function seedDevData(db: Database): Promise<SeedSummary> {
  // A fixed reference instant keeps re-runs identical.
  const seededAt = new Date('2026-11-02T09:00:00Z');
  const roles = await db.role.findMany();
  const roleId = (name: RoleName): string => {
    const role = roles.find((candidate) => candidate.name === name);
    if (!role) throw new Error(`Role ${name} is missing; run the migrations first.`);
    return role.id;
  };
  const adminId = seedIds.user('admin');

  await db.$transaction(async (tx) => {
    for (const user of SEED_USERS) {
      const id = seedIds.user(user.key);
      const approved = user.status === 'ACTIVE' || user.status === 'SUSPENDED';
      const data = {
        phoneE164: user.phone,
        name: user.name,
        status: user.status,
        statusReason: user.statusReason ?? null,
        statusChangedAt: seededAt,
        phoneVerifiedAt: user.key === 'admin' ? null : seededAt,
        approvedAt: approved && user.key !== 'admin' ? seededAt : null,
        approvedById: approved && user.key !== 'admin' ? adminId : null,
      };
      await tx.user.upsert({ where: { id }, create: { id, ...data }, update: data });
      for (const role of user.roles) {
        await tx.userRole.upsert({
          where: { userId_roleId: { userId: id, roleId: roleId(role) } },
          create: { userId: id, roleId: roleId(role), assignedAt: seededAt },
          update: {},
        });
      }
    }

    for (const course of COURSES) {
      const id = seedIds.course(course.key);
      const data = {
        name: course.name,
        description: course.description,
        status: course.status,
        archivedAt: course.status === 'ARCHIVED' ? seededAt : null,
        createdById: adminId,
      };
      await tx.course.upsert({ where: { id }, create: { id, ...data }, update: data });
    }

    for (const group of GROUPS) {
      const id = seedIds.group(group.key);
      const data = {
        courseId: seedIds.course(group.course),
        name: group.name,
        description: group.description,
        createdById: adminId,
      };
      await tx.group.upsert({ where: { id }, create: { id, ...data }, update: data });
    }

    for (const [index, enrollment] of ENROLLMENTS.entries()) {
      const id = seedId(4, index + 1);
      const removed = enrollment.status === 'REMOVED';
      const data = {
        studentId: seedIds.user(enrollment.student),
        groupId: seedIds.group(enrollment.group),
        status: enrollment.status,
        enrolledAt: seededAt,
        enrolledById: adminId,
        removedAt: removed ? seededAt : null,
        removedById: removed ? adminId : null,
        removalReason: removed ? 'Moved to the Saturday group.' : null,
      };
      await tx.enrollment.upsert({ where: { id }, create: { id, ...data }, update: data });
    }

    for (const [index, assignment] of ASSIGNMENTS.entries()) {
      const id = seedId(5, index + 1);
      const removed = assignment.status === 'REMOVED';
      const data = {
        instructorId: seedIds.user(assignment.instructor),
        groupId: seedIds.group(assignment.group),
        status: assignment.status,
        assignedAt: seededAt,
        assignedById: adminId,
        removedAt: removed ? seededAt : null,
        removedById: removed ? adminId : null,
      };
      await tx.instructorAssignment.upsert({
        where: { id },
        create: { id, ...data },
        update: data,
      });
    }
  });

  return {
    users: SEED_USERS.length,
    courses: COURSES.length,
    groups: GROUPS.length,
    enrollments: ENROLLMENTS.length,
    assignments: ASSIGNMENTS.length,
  };
}
