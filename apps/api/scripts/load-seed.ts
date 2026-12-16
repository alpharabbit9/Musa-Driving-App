/**
 * People and history for the load test (infra/load/README.md): one admin, one instructor, one
 * group with 150 students, and a year of finished classes with results, so lists and totals work
 * on realistic amounts of data.
 *
 * It EMPTIES the database first, so it only accepts a local database whose name ends in `_load`.
 */
import { createDatabase } from '../src/infrastructure/database/prisma.js';
import type { RoleName } from '../src/generated/prisma/client.js';

const STUDENTS = 150;
const PAST_CLASSES = 200;
const DAY = 24 * 3600 * 1000;

const url = new URL(process.env['DATABASE_URL'] ?? 'postgresql://unset/unset');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || !url.pathname.endsWith('_load')) {
  console.error('Refusing: DATABASE_URL must be a local database whose name ends in _load.');
  process.exit(1);
}

/** Ofcom's drama numbers: +447700900000 to +447700900999 never belong to anyone. */
const phone = (n: number) => `+447700900${n.toString().padStart(3, '0')}`;

const db = createDatabase(url.toString());
try {
  // The history tables refuse DELETE (append-only trigger), so empty everything with TRUNCATE.
  await db.$executeRaw`TRUNCATE users, otp_challenges, groups, meetings, platform_settings, security_events, outbox_events CASCADE`;
  const person = (n: number, name: string, role: RoleName) =>
    db.user.create({
      data: {
        phoneE164: phone(n),
        name,
        status: 'ACTIVE',
        roles: { create: { role: { connect: { name: role } } } },
      },
      select: { id: true },
    });

  const admin = await person(1, 'Load Admin', 'ADMIN');
  const host = await person(2, 'Load Instructor', 'INSTRUCTOR');
  const students: string[] = [];
  for (let i = 0; i < STUDENTS; i++) {
    students.push((await person(100 + i, `Student ${i + 1}`, 'STUDENT')).id);
  }
  const group = await db.group.create({
    data: {
      name: 'Load test group',
      createdById: admin.id,
      assignments: { create: { instructorId: host.id, assignedById: admin.id } },
      enrollments: {
        create: students.map((studentId) => ({ studentId, enrolledById: admin.id })),
      },
    },
    select: { id: true },
  });

  const now = Date.now();
  for (let i = 1; i <= PAST_CLASSES; i++) {
    const startedAt = new Date(now - i * 1.8 * DAY);
    const endedAt = new Date(startedAt.getTime() + 3600_000);
    const meeting = await db.meeting.create({
      data: {
        title: `Past class ${i}`,
        groupId: group.id,
        hostId: host.id,
        createdById: host.id,
        type: 'SCHEDULED',
        status: 'ENDED',
        startsAt: startedAt,
        endsAt: endedAt,
        startedAt,
        endedAt,
        attendanceCalculatedAt: endedAt,
      },
      select: { id: true },
    });
    await db.attendanceSummary.createMany({
      data: students.map((userId, n) => {
        const percentage = 40 + ((n * 7 + i * 13) % 60);
        return {
          meetingId: meeting.id,
          userId,
          attendedSeconds: percentage * 36,
          meetingSeconds: 3600,
          percentage,
          thresholdPercent: 75,
          result: percentage >= 75 ? ('PRESENT' as const) : ('ABSENT' as const),
          calculatedAt: endedAt,
        };
      }),
    });
  }
  // A few classes ahead, so the home screens have something to show.
  for (let i = 1; i <= 10; i++) {
    await db.meeting.create({
      data: {
        title: `Coming class ${i}`,
        groupId: group.id,
        hostId: host.id,
        createdById: host.id,
        type: 'SCHEDULED',
        status: 'SCHEDULED',
        startsAt: new Date(now + i * DAY),
        endsAt: new Date(now + i * DAY + 3600_000),
      },
    });
  }
  console.log(
    `Ready: ${STUDENTS} students, ${PAST_CLASSES} past classes, group ${group.id}. ` +
      `Admin ${phone(1)}, instructor ${phone(2)}, students from ${phone(100)}.`,
  );
} finally {
  await db.$disconnect();
}
