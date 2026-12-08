import type { AccountStatus, RoleName, SessionScope } from '../../generated/prisma/client.js';
import type { DbClient } from '../../infrastructure/database/transaction.js';
import { UnauthenticatedError } from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';

/**
 * What the app needs to decide where the person goes: account status, roles and session scope
 * (GET /auth/me, and the sign-in response).
 */
export interface MeView {
  user: {
    id: string;
    name: string | null;
    phoneE164: string;
    status: AccountStatus;
    roles: RoleName[];
    createdAt: Date;
  };
  session: { id: string; scope: SessionScope; expiresAt: Date };
}

/** Roles in a fixed order, so responses are stable. */
const ROLE_ORDER: RoleName[] = ['ADMIN', 'INSTRUCTOR', 'STUDENT'];

export function sortRoles(roles: RoleName[]): RoleName[] {
  return [...roles].sort((a, b) => ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b));
}

export async function loadMe(
  client: DbClient,
  ids: { userId: string; sessionId: string },
): Promise<MeView> {
  const session = await client.session.findUnique({
    where: { id: ids.sessionId },
    select: {
      id: true,
      scope: true,
      expiresAt: true,
      userId: true,
      user: {
        select: {
          id: true,
          name: true,
          phoneE164: true,
          status: true,
          createdAt: true,
          roles: { select: { role: { select: { name: true } } } },
        },
      },
    },
  });
  // `authenticate` already checked this session; it can only vanish if the user was deleted.
  if (!session || session.userId !== ids.userId) {
    throw new UnauthenticatedError(
      'You have been signed out. Please sign in again.',
      ErrorCode.SESSION_REVOKED,
    );
  }
  const { user } = session;
  return {
    user: {
      id: user.id,
      name: user.name,
      phoneE164: user.phoneE164,
      status: user.status,
      roles: sortRoles(user.roles.map((entry) => entry.role.name)),
      createdAt: user.createdAt,
    },
    session: { id: session.id, scope: session.scope, expiresAt: session.expiresAt },
  };
}
