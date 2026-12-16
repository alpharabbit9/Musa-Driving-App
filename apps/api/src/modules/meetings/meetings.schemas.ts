import { z } from 'zod';
import { pageQuerySchema } from '../../shared/http/pagination.js';
import { LOCAL_DATE_TIME } from '../../shared/time/zoned-time.js';
import { PersonRefSchema, PersonSchema } from '../admin/admin.schemas.js';
import { isoDateTime } from '../auth/auth.schemas.js';

/**
 * Request and response shapes for meetings, join codes and join eligibility (plan.md Phase 6).
 * The same schemas validate requests and generate the OpenAPI contract (meetings.openapi.ts).
 *
 * Times: the API answers in UTC (`startsAt`) and also gives the London wall-clock time
 * (`startsAtLocal`). People schedule in London time (`startsAtLocal` in requests), so a class
 * set for 18:00 stays at 18:00 across the GMT ↔ BST changes (plan.md A5).
 */

export const MEETING_LIMITS = {
  minDurationMinutes: 15,
  maxDurationMinutes: 360,
  defaultDurationMinutes: 60,
  maxCapacity: 1000,
  /** How far ahead a class can be scheduled. */
  maxDaysAhead: 366,
} as const;

// Path parameters ---------------------------------------------------------------------------

export const meetingIdParams = z.object({ meetingId: z.uuid() });

// Query strings -----------------------------------------------------------------------------

export const MeetingStatusSchema = z
  .enum(['SCHEDULED', 'LIVE', 'ENDED', 'CANCELLED'])
  .meta({ id: 'MeetingStatus' });

export const MeetingTypeSchema = z.enum(['INSTANT', 'SCHEDULED']).meta({ id: 'MeetingType' });

export const meetingsQuery = pageQuerySchema.extend({
  when: z
    .enum(['upcoming', 'past', 'all'])
    .default('upcoming')
    .meta({
      description:
        'upcoming: scheduled and not yet over, or live (also one running late), soonest first. ' +
        'past: ended, cancelled or over, newest first. all: everything, soonest first.',
    }),
  from: isoDateTime.optional().meta({ description: 'Starts at or after this instant.' }),
  to: isoDateTime.optional().meta({ description: 'Starts before this instant.' }),
  groupId: z.uuid().optional(),
  status: MeetingStatusSchema.optional(),
  q: z.string().trim().max(100).optional().meta({ description: 'Part of the title, any case.' }),
});

// Request bodies ----------------------------------------------------------------------------

const titleSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'Use 2 characters or more.').max(160, 'Use 160 characters or fewer.'));

const descriptionSchema = z
  .string()
  .trim()
  .max(4000, 'Use 4,000 characters or fewer.')
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .meta({ description: 'Optional. An empty string or null clears it.' });

const startsAtLocalSchema = z
  .string()
  .regex(LOCAL_DATE_TIME, 'Use the format YYYY-MM-DDTHH:mm.')
  .meta({
    description: 'Start time on a clock in London (Europe/London), with no offset.',
    example: '2027-03-29T18:00',
  });

const durationSchema = z.coerce
  .number()
  .int()
  .min(MEETING_LIMITS.minDurationMinutes, 'A class must be at least 15 minutes long.')
  .max(MEETING_LIMITS.maxDurationMinutes, 'A class can be at most 6 hours long.');

const capacitySchema = z
  .number()
  .int()
  .min(1, 'Allow at least 1 student.')
  .max(MEETING_LIMITS.maxCapacity, 'Use 1,000 or fewer.')
  .nullable()
  .meta({ description: 'Most students at once. Null uses the platform default.' });

const settingsFields = {
  capacity: capacitySchema.optional(),
  allowStudentMic: z.boolean().optional(),
  allowStudentCamera: z.boolean().optional(),
  allowStudentScreenShare: z.boolean().optional(),
};

export const createMeetingBody = z
  .strictObject({
    groupId: z.uuid(),
    title: titleSchema.meta({ example: 'Road signs and markings' }),
    description: descriptionSchema.optional(),
    type: MeetingTypeSchema,
    startsAtLocal: startsAtLocalSchema.optional().meta({
      description: 'Required for SCHEDULED; not allowed for INSTANT (it starts now).',
    }),
    durationMinutes: durationSchema.default(MEETING_LIMITS.defaultDurationMinutes),
    hostId: z
      .uuid()
      .optional()
      .meta({
        description:
          'Admins only: the instructor who runs the class (assigned to the group), or the admin. ' +
          'Defaults to the caller.',
      }),
    ...settingsFields,
  })
  .superRefine((body, ctx) => {
    if (body.type === 'SCHEDULED' && !body.startsAtLocal) {
      ctx.addIssue({ code: 'custom', path: ['startsAtLocal'], message: 'Choose a start time.' });
    }
    if (body.type === 'INSTANT' && body.startsAtLocal) {
      ctx.addIssue({
        code: 'custom',
        path: ['startsAtLocal'],
        message: 'An instant class starts now; leave the start time out.',
      });
    }
  })
  .meta({ id: 'CreateMeeting' });

export const updateMeetingBody = z
  .strictObject({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    startsAtLocal: startsAtLocalSchema.optional().meta({
      description: 'Scheduled classes only, before they start.',
    }),
    durationMinutes: durationSchema.optional(),
    ...settingsFields,
  })
  .refine((body) => Object.keys(body).length > 0, {
    error: 'Change at least one field.',
  })
  .meta({ id: 'UpdateMeeting' });

const reasonSchema = z
  .string()
  .trim()
  .min(3, 'Give a short reason (3 characters or more).')
  .max(500, 'Use 500 characters or fewer.');

export const cancelMeetingBody = z
  .strictObject({ reason: reasonSchema.optional() })
  .meta({ id: 'CancelMeeting' });

export const joinByCodeBody = z
  .strictObject({
    code: z.string().min(1).max(40).meta({
      description: 'The join code, or the last part of a class link. Any case, dash optional.',
      example: 'ABCD-EFGH',
    }),
  })
  .meta({ id: 'JoinByCode' });

export const joinMeetingBody = z
  .strictObject({
    code: z
      .string()
      .max(40)
      .optional()
      .meta({
        description:
          'The join code (any case, with or without the dash). Hosts (the assigned instructor and ' +
          'admins) can leave it out.',
        example: 'ABCD-EFGH',
      }),
  })
  .meta({ id: 'JoinMeeting' });

// Responses ---------------------------------------------------------------------------------

const localTime = z.string().meta({
  description: 'The same instant on a clock in London (YYYY-MM-DDTHH:mm).',
  example: '2027-03-29T18:00',
});

export const MeetingSummarySchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    type: MeetingTypeSchema,
    status: MeetingStatusSchema,
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    startsAtLocal: localTime,
    endsAtLocal: localTime,
    timeZone: z.string().meta({ example: 'Europe/London' }),
    durationMinutes: z.number().int(),
    startedAt: isoDateTime.nullable(),
    endedAt: isoDateTime.nullable(),
    cancelledAt: isoDateTime.nullable(),
    cancellationReason: z.string().nullable(),
    group: z.object({ id: z.uuid(), name: z.string() }),
    host: PersonRefSchema,
  })
  .meta({ id: 'MeetingSummary' });

export const JoinCodeStatusSchema = z
  .object({
    active: z.boolean().meta({ description: 'False after an admin revoked it.' }),
    createdAt: isoDateTime.nullable().meta({ description: 'When the current code was made.' }),
  })
  .meta({
    id: 'JoinCodeStatus',
    description: 'Never contains the code. Hosts read it from GET …/join-code.',
  });

export const MeetingDetailSchema = MeetingSummarySchema.extend({
  host: PersonSchema,
  description: z.string().nullable(),
  locked: z.boolean().meta({ description: 'Live, and a host has stopped new joins.' }),
  settings: z.object({
    capacity: z.number().int().nullable().meta({ description: 'Null: the platform default.' }),
    effectiveCapacity: z.number().int(),
    allowStudentMic: z.boolean(),
    allowStudentCamera: z.boolean(),
    allowStudentScreenShare: z.boolean(),
  }),
  createdBy: PersonRefSchema,
  createdAt: isoDateTime,
  joinCode: JoinCodeStatusSchema.nullable().meta({
    description: 'Hosts only; null for students.',
  }),
  viewer: z
    .object({
      canManage: z.boolean().meta({ description: 'Edit, start, end or cancel.' }),
      canRotateJoinCode: z.boolean(),
      canRevokeJoinCode: z.boolean().meta({ description: 'Admins only.' }),
      joinsAsHost: z.boolean().meta({ description: 'Joins without a code.' }),
    })
    .meta({ description: 'What the caller may do, so the app shows the right controls.' }),
  features: z.object({
    videoEnabled: z.boolean().meta({
      description:
        'Video classes are on (the platform setting, and LiveKit is configured). The app hides ' +
        '"Enter class" while it is off.',
    }),
  }),
}).meta({ id: 'MeetingDetail' });

const linkSchema = z
  .url()
  .nullable()
  .meta({
    description:
      'Opens the app where it is installed, the join website otherwise. Null when the website ' +
      'isn’t set up.',
    example: 'https://join.example.org/join/ABCD-EFGH',
  });

export const IssuedJoinCodeSchema = z
  .object({
    code: z.string().meta({
      description: 'For the class’s hosts to share.',
      example: 'ABCD-EFGH',
    }),
    link: linkSchema,
    createdAt: isoDateTime,
  })
  .meta({ id: 'IssuedJoinCode' });

export const SharedJoinCodeSchema = z
  .object({
    active: z.boolean().meta({ description: 'False: no code works. Make a new one.' }),
    code: z
      .string()
      .nullable()
      .meta({
        description:
          'Null when there is no active code, or it was made before codes could be shown again: ' +
          'make a new one to share it.',
        example: 'ABCD-EFGH',
      }),
    link: linkSchema,
    createdAt: isoDateTime.nullable(),
  })
  .meta({ id: 'SharedJoinCode' });

export const CreatedMeetingSchema = z
  .object({ meeting: MeetingDetailSchema, joinCode: IssuedJoinCodeSchema })
  .meta({ id: 'CreatedMeeting' });

export const MeetingActionSchema = z
  .object({ changed: z.boolean(), meeting: MeetingDetailSchema })
  .meta({ id: 'MeetingActionResult' });

export const RevokedJoinCodeSchema = z
  .object({ changed: z.boolean(), joinCode: JoinCodeStatusSchema })
  .meta({ id: 'RevokedJoinCode' });

export const JOIN_DENIAL_REASONS = [
  'MEETING_CANCELLED',
  'MEETING_ENDED',
  'MEETING_LOCKED',
  'CODE_REQUIRED',
  'CODE_INVALID',
  'NOT_ENROLLED',
  'BANNED',
  'NOT_OPEN_YET',
  'MEETING_FULL',
] as const;

export const JoinDenialReasonSchema = z.enum(JOIN_DENIAL_REASONS).meta({
  id: 'JoinDenialReason',
  description:
    'MEETING_CANCELLED / MEETING_ENDED: the class is over or off. MEETING_LOCKED: no new joins. ' +
    'CODE_REQUIRED / CODE_INVALID: no code, or the code is wrong, replaced, revoked or for ' +
    'another class. NOT_ENROLLED: not in the class group. BANNED: removed from this class. ' +
    'NOT_OPEN_YET: opens 15 minutes before the start (see opensAt), or as soon as a host starts ' +
    'it. MEETING_FULL: at capacity.',
});

export const JoinEligibilitySchema = z
  .object({
    eligible: z.boolean(),
    reason: JoinDenialReasonSchema.nullable(),
    message: z.string().meta({ description: 'A plain-English sentence for the person.' }),
    role: z.enum(['HOST', 'STUDENT']).nullable(),
    opensAt: isoDateTime.nullable().meta({ description: 'When students can enter.' }),
    meeting: z.object({
      id: z.uuid(),
      title: z.string(),
      status: MeetingStatusSchema,
      startsAt: isoDateTime,
      endsAt: isoDateTime,
      startsAtLocal: localTime,
    }),
    capabilities: z
      .object({ mic: z.boolean(), camera: z.boolean(), screenShare: z.boolean() })
      .nullable()
      .meta({ description: 'What the person may publish in the room, when eligible.' }),
    connection: z
      .object({
        url: z.string().meta({ description: 'The LiveKit server to connect to (wss://…).' }),
        token: z.string().meta({
          description:
            'Short-lived room token. Its room, identity and permissions are set by the server.',
        }),
        room: z.string(),
        identity: z.string().meta({ example: 'user:01936b2e-…' }),
        expiresAt: isoDateTime.meta({
          description:
            'Connect before this. An open connection outlives it; after a drop, call join again.',
        }),
      })
      .nullable()
      .meta({
        description:
          'How to enter the room. Null unless eligible, the class is live and video is on ' +
          '(features.videoEnabled). Hosts must start the class first.',
      }),
  })
  .meta({ id: 'JoinEligibility' });

export type MeetingsQuery = z.infer<typeof meetingsQuery>;
export type CreateMeetingBody = z.infer<typeof createMeetingBody>;
export type UpdateMeetingBody = z.infer<typeof updateMeetingBody>;
export type JoinDenialReason = z.infer<typeof JoinDenialReasonSchema>;
