import type {
  AccountStatus,
  DevicePlatform,
  Prisma,
  RoleName,
  SessionRevocationReason,
  SessionScope,
} from '../../generated/prisma/client.js';
import { sortRoles } from '../auth/me.js';

/**
 * What admins see of users and sessions, and the Prisma selects that load exactly that.
 * Admins see full phone numbers (they contact people); nothing else sensitive is selected.
 */

export interface PersonRef {
  id: string;
  name: string | null;
}

export interface AdminUserView {
  id: string;
  name: string | null;
  phoneE164: string;
  status: AccountStatus;
  statusReason: string | null;
  roles: RoleName[];
  signedIn: boolean;
  createdAt: Date;
  statusChangedAt: Date;
  lastSignedInAt: Date | null;
  /** Set once personal data was erased (UK GDPR, Phase 8). */
  erasedAt: Date | null;
  photoUrl: string | null;
}

export interface AdminDeviceView {
  id: string;
  platform: DevicePlatform;
  model: string | null;
  osVersion: string | null;
  appVersion: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

export interface AdminSessionView {
  id: string;
  user: { id: string; name: string | null; phoneE164: string };
  scope: SessionScope;
  active: boolean;
  createdAt: Date;
  expiresAt: Date;
  lastRotatedAt: Date | null;
  revokedAt: Date | null;
  revocationReason: SessionRevocationReason | null;
  revokedBy: PersonRef | null;
  device: AdminDeviceView | null;
}

export interface AdminUserDetailView extends AdminUserView {
  phoneVerifiedAt: Date | null;
  approvedAt: Date | null;
  approvedBy: PersonRef | null;
  createdBy: PersonRef | null;
  roleAssignments: { role: RoleName; assignedAt: Date; assignedBy: PersonRef | null }[];
  /** The newest one. Kept for app versions from before staff could have two. */
  activeSession: AdminSessionView | null;
  activeSessions: AdminSessionView[];
}

const personRef = { select: { id: true, name: true } } as const;

/** Sessions that still grant access: not revoked and not expired. */
export function activeSessionWhere(now: Date) {
  return { revokedAt: null, expiresAt: { gt: now } } satisfies Prisma.SessionWhereInput;
}

export const sessionSelect = {
  id: true,
  scope: true,
  createdAt: true,
  expiresAt: true,
  lastRotatedAt: true,
  revokedAt: true,
  revocationReason: true,
  revokedBy: personRef,
  user: { select: { id: true, name: true, phoneE164: true } },
  device: {
    select: {
      id: true,
      platform: true,
      model: true,
      osVersion: true,
      appVersion: true,
      firstSeenAt: true,
      lastSeenAt: true,
    },
  },
} as const satisfies Prisma.SessionSelect;

type SessionRow = Prisma.SessionGetPayload<{ select: typeof sessionSelect }>;

export function toSessionView(row: SessionRow, now: Date): AdminSessionView {
  return {
    id: row.id,
    user: row.user,
    scope: row.scope,
    active: row.revokedAt === null && row.expiresAt > now,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    lastRotatedAt: row.lastRotatedAt,
    revokedAt: row.revokedAt,
    revocationReason: row.revocationReason,
    revokedBy: row.revokedBy,
    device: row.device,
  };
}

export function userSelect(now: Date) {
  return {
    id: true,
    name: true,
    phoneE164: true,
    status: true,
    statusReason: true,
    createdAt: true,
    statusChangedAt: true,
    lastSignedInAt: true,
    erasedAt: true,
    roles: { select: { role: { select: { name: true } } } },
    sessions: { where: activeSessionWhere(now), select: { id: true }, take: 1 },
  } as const satisfies Prisma.UserSelect;
}

type UserRow = Prisma.UserGetPayload<{ select: ReturnType<typeof userSelect> }>;

export function toUserView(row: UserRow): AdminUserView {
  return {
    id: row.id,
    name: row.name,
    phoneE164: row.phoneE164,
    status: row.status,
    statusReason: row.statusReason,
    roles: sortRoles(row.roles.map((entry) => entry.role.name)),
    signedIn: row.sessions.length > 0,
    createdAt: row.createdAt,
    statusChangedAt: row.statusChangedAt,
    lastSignedInAt: row.lastSignedInAt,
    erasedAt: row.erasedAt,
    photoUrl: null,
  };
}

export function userDetailSelect(now: Date) {
  return {
    ...userSelect(now),
    phoneVerifiedAt: true,
    approvedAt: true,
    approvedBy: personRef,
    createdBy: personRef,
    roles: {
      select: { assignedAt: true, assignedBy: personRef, role: { select: { name: true } } },
    },
    sessions: {
      where: activeSessionWhere(now),
      select: sessionSelect,
      orderBy: { createdAt: 'desc' },
    },
  } as const satisfies Prisma.UserSelect;
}

type UserDetailRow = Prisma.UserGetPayload<{ select: ReturnType<typeof userDetailSelect> }>;

export function toUserDetailView(row: UserDetailRow, now: Date): AdminUserDetailView {
  const sessions = row.sessions.map((session) => toSessionView(session, now));
  const order = sortRoles(row.roles.map((entry) => entry.role.name));
  return {
    ...toUserView(row),
    phoneVerifiedAt: row.phoneVerifiedAt,
    approvedAt: row.approvedAt,
    approvedBy: row.approvedBy,
    createdBy: row.createdBy,
    roleAssignments: [...row.roles]
      .sort((a, b) => order.indexOf(a.role.name) - order.indexOf(b.role.name))
      .map((entry) => ({
        role: entry.role.name,
        assignedAt: entry.assignedAt,
        assignedBy: entry.assignedBy,
      })),
    activeSession: sessions[0] ?? null,
    activeSessions: sessions,
  };
}
