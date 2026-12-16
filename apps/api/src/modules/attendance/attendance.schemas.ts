import { z } from 'zod';
import { pageQuerySchema } from '../../shared/http/pagination.js';
import { PersonRefSchema, PersonSchema } from '../admin/admin.schemas.js';
import { isoDateTime } from '../auth/auth.schemas.js';
import { MeetingSummarySchema } from '../meetings/meetings.schemas.js';

/**
 * Request and response shapes for attendance (plan.md Phase 11; screens S7, I9, I10, A9). The
 * same schemas validate requests and generate the OpenAPI contract (attendance.openapi.ts).
 */

export const attendanceMeetingParams = z.object({ meetingId: z.uuid() });
export const attendancePersonParams = z.object({ meetingId: z.uuid(), userId: z.uuid() });
export const attendanceStudentParams = z.object({ userId: z.uuid() });
export const attendanceIdParams = z.object({ attendanceId: z.uuid() });

export const attendanceMeetingsQuery = pageQuerySchema.extend({
  groupId: z.uuid().optional(),
  needsReview: z
    .enum(['true', 'false'])
    .optional()
    .meta({ description: 'true: only classes with a record an admin needs to check.' }),
  q: z.string().trim().max(100).optional().meta({ description: 'Part of the title, any case.' }),
});

export const attendanceHistoryQuery = pageQuerySchema;

const correctionFields = {
  joinedAt: isoDateTime.meta({ description: 'When they joined.' }),
  leftAt: isoDateTime.meta({
    description: 'When they left. The same as joinedAt means no time is counted.',
  }),
  reason: z
    .string()
    .trim()
    .min(3, 'Give a short reason (3 characters or more).')
    .max(500, 'Use 500 characters or fewer.')
    .meta({ description: 'Kept with the record and in the activity log.' }),
};
const inOrder = (body: { joinedAt: string; leftAt: string }) =>
  Date.parse(body.leftAt) >= Date.parse(body.joinedAt);
const orderIssue = {
  path: ['leftAt'],
  error: 'The leaving time can’t be before the joining time.',
};

export const correctAttendanceBody = z
  .strictObject(correctionFields)
  .refine(inOrder, orderIssue)
  .meta({ id: 'CorrectAttendance' });

export const addAttendanceBody = z
  .strictObject({ meetingId: z.uuid(), userId: z.uuid(), ...correctionFields })
  .refine(inOrder, orderIssue)
  .meta({ id: 'AddAttendance' });

// Responses -----------------------------------------------------------------------------------

export const AttendanceResultSchema = z.enum(['PRESENT', 'ABSENT', 'PENDING']).meta({
  id: 'AttendanceResult',
  description:
    'PENDING: the class isn’t finished, no minimum percentage is set, or the record needs an ' +
    'admin to check it (needsReview).',
});

export const AttendanceStateSchema = z.enum(['NOT_STARTED', 'LIVE', 'CALCULATING', 'READY']).meta({
  id: 'AttendanceState',
  description:
    'NOT_STARTED: nothing recorded (also cancelled classes). LIVE: figures so far. ' +
    'CALCULATING: the class just ended; results follow in a few minutes. READY: final, until ' +
    'a correction.',
});

const figures = {
  result: AttendanceResultSchema,
  percentage: z.number().meta({ description: '0–100, two decimal places.', example: 87.5 }),
  attendedSeconds: z.number().int(),
  needsReview: z.boolean().meta({
    description: 'Some of the record is uncertain, so it isn’t counted until an admin checks it.',
  }),
};

export const AttendanceTotalsSchema = z
  .object({
    students: z.number().int(),
    present: z.number().int(),
    absent: z.number().int(),
    pending: z.number().int(),
    needsReview: z.number().int(),
  })
  .meta({ id: 'AttendanceTotals' });

export const StudentAttendanceSchema = z
  .object({
    user: PersonSchema,
    ...figures,
    inClassNow: z.boolean(),
    firstJoinedAt: isoDateTime.nullable(),
    lastLeftAt: isoDateTime.nullable().meta({ description: 'Null while they are in the class.' }),
    connections: z.number().int().meta({ description: 'How many times they joined.' }),
  })
  .meta({ id: 'StudentAttendance' });

const classFigures = {
  meeting: MeetingSummarySchema,
  state: AttendanceStateSchema,
  thresholdPercent: z
    .number()
    .nullable()
    .meta({ description: 'The minimum percentage used. Null: none is set yet.' }),
  meetingSeconds: z.number().int().meta({ description: 'How long the class was live.' }),
};

export const MeetingAttendanceSchema = z
  .object({
    ...classFigures,
    totals: AttendanceTotalsSchema,
    students: z.array(StudentAttendanceSchema),
  })
  .meta({ id: 'MeetingAttendance' });

export const AttendanceIntervalSchema = z
  .object({
    id: z.uuid(),
    joinedAt: isoDateTime,
    leftAt: isoDateTime.nullable(),
    needsReview: z.boolean(),
    correction: z
      .object({ reason: z.string(), by: PersonRefSchema.nullable(), at: isoDateTime })
      .nullable()
      .meta({ description: 'Set when an admin entered or changed this time.' }),
  })
  .meta({ id: 'AttendanceInterval' });

export const PersonAttendanceSchema = z
  .object({
    ...classFigures,
    student: StudentAttendanceSchema,
    intervals: z.array(AttendanceIntervalSchema),
    canCorrect: z.boolean().meta({ description: 'Admins, once the class has ended.' }),
  })
  .meta({ id: 'PersonAttendance' });

export const AttendanceMeetingSchema = z
  .object({
    meeting: MeetingSummarySchema,
    state: AttendanceStateSchema,
    totals: AttendanceTotalsSchema,
  })
  .meta({ id: 'AttendanceMeeting' });

export const AttendanceRecordSchema = z
  .object({
    meeting: MeetingSummarySchema,
    ...figures,
    meetingSeconds: z.number().int(),
    thresholdPercent: z.number().nullable(),
  })
  .meta({ id: 'AttendanceRecord' });

export const AttendanceHistorySchema = z
  .object({
    student: PersonSchema,
    totals: z
      .object({
        classes: z.number().int(),
        present: z.number().int(),
        absent: z.number().int(),
        pending: z.number().int(),
      })
      .meta({ description: 'Over every class, not only this page.' }),
    records: z.array(AttendanceRecordSchema),
  })
  .meta({ id: 'AttendanceHistory' });

export type AttendanceMeetingsQuery = z.infer<typeof attendanceMeetingsQuery>;
export type AttendanceHistoryQuery = z.infer<typeof attendanceHistoryQuery>;
export type CorrectAttendanceBody = z.infer<typeof correctAttendanceBody>;
export type AddAttendanceBody = z.infer<typeof addAttendanceBody>;
