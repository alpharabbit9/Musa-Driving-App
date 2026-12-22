import { z } from 'zod';
import { pageQuerySchema, sortQuerySchema } from '../../shared/http/pagination.js';
import {
  AccountStatusSchema,
  isoDateTime,
  RoleSchema,
  SessionScopeSchema,
} from '../auth/auth.schemas.js';
import { personNameSchema } from '../users/users.service.js';

/**
 * Request and response shapes for /admin (plan.md Phase 4). The same schemas validate requests
 * and generate the OpenAPI contract (admin.openapi.ts).
 */

// Path parameters ---------------------------------------------------------------------------

export const userIdParams = z.object({ userId: z.uuid() });
export const sessionIdParams = z.object({ sessionId: z.uuid() });
export const userRoleParams = z.object({ userId: z.uuid(), role: RoleSchema });

// Query strings -----------------------------------------------------------------------------

export const USER_SORT_FIELDS = ['name', 'createdAt', 'lastSignedInAt', 'statusChangedAt'] as const;

export const usersQuery = pageQuerySchema.extend({
  q: z.string().trim().max(100).optional().meta({
    description: 'Part of a name (any case) or at least 3 digits of a phone number.',
    example: 'clarke',
  }),
  role: RoleSchema.optional(),
  status: AccountStatusSchema.optional(),
  sort: sortQuerySchema(USER_SORT_FIELDS, '-createdAt').meta({
    description: `One of ${USER_SORT_FIELDS.join(', ')}; prefix with - for descending.`,
    example: '-createdAt',
  }),
});

export const registrationsQuery = pageQuerySchema.extend({
  status: z.enum(['PENDING_APPROVAL', 'REJECTED']).default('PENDING_APPROVAL').meta({
    description: 'The review queue (oldest first), or past rejections (newest first).',
  }),
});

export const sessionsQuery = pageQuerySchema.extend({
  status: z.enum(['active', 'all']).default('active').meta({
    description: 'active: not revoked and not expired. all: includes ended sessions.',
  }),
  userId: z.uuid().optional(),
  platform: z.enum(['ANDROID', 'IOS', 'WEB']).optional(),
});

export const userSessionsQuery = pageQuerySchema;

const ACTION_PATTERN = /^[a-z_]+\.(?:[a-z_]+|\*)$/;

export const auditLogsQuery = pageQuerySchema.extend({
  actorId: z.uuid().optional(),
  action: z
    .string()
    .max(400)
    .optional()
    .transform((value) =>
      (value ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    )
    .pipe(
      z
        .array(
          z
            .string()
            .regex(
              ACTION_PATTERN,
              'Use an action name such as account.approved, or account.* for a whole group.',
            ),
        )
        .max(10, 'Filter by 10 actions or fewer.'),
    )
    .meta({
      description:
        'Comma-separated action names; `group.*` matches a whole group, e.g. `account.*,role.*`.',
      example: 'account.*',
    }),
  targetType: z.string().trim().max(60).optional().meta({ example: 'user' }),
  targetId: z.string().trim().max(100).optional(),
  from: z.iso.datetime().optional().meta({ description: 'Inclusive.' }),
  to: z.iso.datetime().optional().meta({ description: 'Exclusive.' }),
});

// Request bodies ----------------------------------------------------------------------------

const reasonSchema = z
  .string()
  .trim()
  .min(3, 'Give a short reason (3 characters or more).')
  .max(500, 'Use 500 characters or fewer.')
  .meta({ description: 'Shown to the person in the app.', example: 'Duplicate registration.' });

export const rejectBody = z
  .strictObject({ reason: reasonSchema })
  .meta({ id: 'RejectRegistration' });

export const statusChangeBody = z
  .strictObject({ reason: reasonSchema.optional() })
  .meta({ id: 'AccountStatusChange', description: 'The reason is optional but recommended.' });

const phoneInput = z.string().min(1).max(32).meta({
  description: 'Any common format. UK numbers can omit +44; others need their country code.',
  example: '07700 900123',
});

export const createUserBody = z
  .strictObject({
    phone: phoneInput,
    name: personNameSchema.meta({ example: 'Amelia Clarke' }),
    roles: z
      .array(RoleSchema)
      .min(1, 'Choose at least one role.')
      .max(3)
      .transform((roles) => [...new Set(roles)]),
  })
  .meta({
    id: 'CreateUser',
    description:
      'Creates an ACTIVE account. The person proves the number is theirs at their first sign-in.',
  });

export const updateUserBody = z
  .strictObject({
    name: personNameSchema.optional(),
    phone: phoneInput.optional(),
  })
  .refine((body) => body.name !== undefined || body.phone !== undefined, {
    error: 'Change the name, the phone number, or both.',
  })
  .meta({
    id: 'UpdateUser',
    description: 'A new phone number must be verified again at the next sign-in.',
  });

// Responses ---------------------------------------------------------------------------------

export const PersonRefSchema = z
  .object({ id: z.uuid(), name: z.string().nullable() })
  .meta({ id: 'PersonRef' });

export const photoUrl = z.url().nullable().meta({
  description: 'Signed link to the profile photo, valid for an hour. Null without one.',
});

/** Someone shown with their photo: a group's people, a class's host, attendance. */
export const PersonSchema = z
  .object({ id: z.uuid(), name: z.string().nullable(), photoUrl })
  .meta({ id: 'Person' });

export const AdminUserSchema = z
  .object({
    id: z.uuid(),
    name: z.string().nullable(),
    phoneE164: z.string(),
    status: AccountStatusSchema,
    statusReason: z.string().nullable(),
    roles: z.array(RoleSchema),
    signedIn: z.boolean().meta({ description: 'Has an active session right now.' }),
    createdAt: isoDateTime,
    statusChangedAt: isoDateTime,
    lastSignedInAt: isoDateTime.nullable(),
    erasedAt: isoDateTime.nullable().meta({
      description:
        'When personal data was erased (UK GDPR). The name is null and the number is a ' +
        'placeholder starting +999.',
    }),
    photoUrl,
  })
  .meta({ id: 'AdminUser' });

export const AdminDeviceSchema = z
  .object({
    id: z.uuid(),
    platform: z.enum(['ANDROID', 'IOS', 'WEB']),
    model: z.string().nullable(),
    osVersion: z.string().nullable(),
    appVersion: z.string().nullable(),
    firstSeenAt: isoDateTime,
    lastSeenAt: isoDateTime.meta({ description: 'Updated on every token refresh.' }),
  })
  .meta({ id: 'AdminDevice' });

export const SessionRevocationReasonSchema = z
  .enum([
    'LOGOUT',
    'ADMIN_REVOKED',
    'ACCOUNT_SUSPENDED',
    'ACCOUNT_DEACTIVATED',
    'ACCOUNT_STATUS_CHANGED',
    'REFRESH_TOKEN_REUSE',
    'EXPIRED',
    'SUPERSEDED',
  ])
  .meta({ id: 'SessionRevocationReason' });

export const AdminSessionSchema = z
  .object({
    id: z.uuid(),
    user: z.object({ id: z.uuid(), name: z.string().nullable(), phoneE164: z.string() }),
    scope: SessionScopeSchema,
    active: z.boolean().meta({ description: 'Not revoked and not expired.' }),
    createdAt: isoDateTime,
    expiresAt: isoDateTime,
    lastRotatedAt: isoDateTime.nullable(),
    revokedAt: isoDateTime.nullable(),
    revocationReason: SessionRevocationReasonSchema.nullable(),
    revokedBy: PersonRefSchema.nullable(),
    device: AdminDeviceSchema.nullable(),
  })
  .meta({ id: 'AdminSession' });

export const AdminUserDetailSchema = AdminUserSchema.extend({
  phoneVerifiedAt: isoDateTime
    .nullable()
    .meta({ description: 'Null until the person signs in with this number.' }),
  approvedAt: isoDateTime.nullable(),
  approvedBy: PersonRefSchema.nullable(),
  createdBy: PersonRefSchema.nullable().meta({
    description: 'The admin who created the account; null for self-registration.',
  }),
  roleAssignments: z.array(
    z.object({
      role: RoleSchema,
      assignedAt: isoDateTime,
      assignedBy: PersonRefSchema.nullable(),
    }),
  ),
  activeSession: AdminSessionSchema.nullable().meta({
    description: 'The newest of activeSessions. For app versions from before there could be two.',
  }),
  activeSessions: z.array(AdminSessionSchema).meta({
    description: 'Students: at most one. Instructors and admins: one app and one website session.',
  }),
}).meta({ id: 'AdminUserDetail' });

export const AdminUserActionSchema = z
  .object({
    changed: z.boolean().meta({
      description: 'False when the account was already in the requested state (no side effects).',
    }),
    user: AdminUserDetailSchema,
  })
  .meta({ id: 'AdminUserActionResult' });

export const AdminSessionActionSchema = z
  .object({ changed: z.boolean(), session: AdminSessionSchema })
  .meta({ id: 'AdminSessionActionResult' });

export const AuditLogEntrySchema = z
  .object({
    id: z.uuid(),
    action: z.string().meta({ example: 'account.approved' }),
    actor: PersonRefSchema.nullable().meta({ description: 'Null for system actions.' }),
    systemActor: z.string().nullable().meta({ example: 'cli:admin:create' }),
    targetType: z.string().meta({ example: 'user' }),
    targetId: z.string().nullable(),
    targetName: z.string().nullable().meta({ description: "The user's name, for user targets." }),
    before: z.unknown().nullable(),
    after: z.unknown().nullable(),
    metadata: z.unknown().nullable(),
    requestId: z.string().nullable(),
    createdAt: isoDateTime,
  })
  .meta({ id: 'AuditLogEntry' });

const count = z.number().int().min(0);

export const AdminDashboardSchema = z
  .object({
    pendingRegistrations: count,
    usersByStatus: z.object({
      PENDING_APPROVAL: count,
      ACTIVE: count,
      REJECTED: count,
      SUSPENDED: count,
      DEACTIVATED: count,
    }),
    activeUsersByRole: z.object({ ADMIN: count, INSTRUCTOR: count, STUDENT: count }),
    activeSessions: count.meta({
      description: 'People signed in now. Someone on both the app and the website counts once.',
    }),
  })
  .meta({ id: 'AdminDashboard' });

export type UsersQuery = z.infer<typeof usersQuery>;
export type RegistrationsQuery = z.infer<typeof registrationsQuery>;
export type SessionsQuery = z.infer<typeof sessionsQuery>;
export type AuditLogsQuery = z.infer<typeof auditLogsQuery>;
export type CreateUserBody = z.infer<typeof createUserBody>;
export type UpdateUserBody = z.infer<typeof updateUserBody>;
