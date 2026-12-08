import { isAdmin } from '../../middleware/authorize.js';
import type { AuthContext } from '../../shared/auth/auth-context.js';

/**
 * User accounts (plan.md Phases 3–4).
 *
 * - Anyone may read their own account.
 * - Only admins read other accounts or manage accounts, roles and sessions.
 * Instructors see their students through group enrollment lists (groups.policy), not here.
 */

export function canViewUser(auth: AuthContext, targetUserId: string): boolean {
  return auth.userId === targetUserId || isAdmin(auth);
}

/** Approve/reject registrations, create users, change status and roles, revoke sessions. */
export function canManageUsers(auth: AuthContext): boolean {
  return isAdmin(auth);
}
