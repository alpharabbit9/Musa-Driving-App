import type { Prisma } from '../../generated/prisma/client.js';
import { hasRole, isAdmin } from '../../middleware/authorize.js';
import type { AuthContext } from '../../shared/auth/auth-context.js';
import type { ScopeLookup } from '../../shared/auth/scope-lookup.js';
import { canTeachGroup, visibleGroupsWhere } from '../groups/groups.policy.js';

/**
 * Meetings (plan.md Phase 6). The meeting's group decides scope: an instructor manages a
 * meeting through an ACTIVE assignment to its group, not by being its host. A host who has
 * been unassigned from the group loses control (AUTHORIZATION §4). Admins manage every
 * meeting (D5).
 *
 * Join codes and join eligibility (AUTHORIZATION §7) are Phase 6 and build on these. Who may
 * rotate a join code waits for plan.md A2 / ADR-007.
 */

export interface MeetingScopeFacts {
  id: string;
  groupId: string;
}

/** Create a meeting for a group (instant or scheduled). */
export function canCreateMeetingForGroup(
  auth: AuthContext,
  groupId: string,
  scope: ScopeLookup,
): Promise<boolean> {
  return canTeachGroup(auth, groupId, scope);
}

/** Edit, start, end or cancel; later also moderate (Phase 11). */
export function canManageMeeting(
  auth: AuthContext,
  meeting: MeetingScopeFacts,
  scope: ScopeLookup,
): Promise<boolean> {
  return canTeachGroup(auth, meeting.groupId, scope);
}

/** See the meeting: managers, enrolled students, and students with explicit access. */
export async function canViewMeeting(
  auth: AuthContext,
  meeting: MeetingScopeFacts,
  scope: ScopeLookup,
): Promise<boolean> {
  if (await canManageMeeting(auth, meeting, scope)) return true;
  if (!hasRole(auth, 'STUDENT')) return false;
  if (await scope.hasActiveEnrollment(auth.userId, meeting.groupId)) return true;
  return scope.hasMeetingAccess(auth.userId, meeting.id);
}

/** The Prisma filter for "meetings this caller may see"; apply before pagination. */
export function visibleMeetingsWhere(auth: AuthContext): Prisma.MeetingWhereInput {
  if (isAdmin(auth)) return {};
  const visible: Prisma.MeetingWhereInput[] = [];
  const groups = visibleGroupsWhere(auth);
  if (groups.OR) {
    visible.push({ group: groups });
  }
  if (hasRole(auth, 'STUDENT')) {
    visible.push({ access: { some: { userId: auth.userId, status: 'GRANTED' } } });
  }
  return visible.length > 0 ? { OR: visible } : { id: { in: [] } };
}
