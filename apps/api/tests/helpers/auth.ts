import type { AccountStatus, RoleName, SessionScope } from '../../src/generated/prisma/client.js';
import type { AuthContext } from '../../src/shared/auth/auth-context.js';
import type { ScopeLookup } from '../../src/shared/auth/scope-lookup.js';

export const USER_ID = '01936b2e-0000-7000-8000-000000000001';
export const SESSION_ID = '01936b2e-0000-7000-8000-0000000000aa';

export function authContext(
  overrides: {
    userId?: string;
    roles?: RoleName[];
    status?: AccountStatus;
    sessionScope?: SessionScope;
  } = {},
): AuthContext {
  return {
    userId: overrides.userId ?? USER_ID,
    sessionId: SESSION_ID,
    sessionScope: overrides.sessionScope ?? 'FULL',
    status: overrides.status ?? 'ACTIVE',
    roles: overrides.roles ?? ['STUDENT'],
  };
}

/** An in-memory ScopeLookup: list the facts that are true; everything else is false. */
export function fakeScope(facts: {
  assignments?: [instructorId: string, groupId: string][];
  enrollments?: [studentId: string, groupId: string][];
  meetingAccess?: [userId: string, meetingId: string][];
}): ScopeLookup & { calls: number } {
  const has = (list: [string, string][] | undefined, a: string, b: string) =>
    (list ?? []).some(([x, y]) => x === a && y === b);
  const lookup = {
    calls: 0,
    hasActiveAssignment(instructorId: string, groupId: string) {
      lookup.calls++;
      return Promise.resolve(has(facts.assignments, instructorId, groupId));
    },
    hasActiveEnrollment(studentId: string, groupId: string) {
      lookup.calls++;
      return Promise.resolve(has(facts.enrollments, studentId, groupId));
    },
    hasMeetingAccess(userId: string, meetingId: string) {
      lookup.calls++;
      return Promise.resolve(has(facts.meetingAccess, userId, meetingId));
    },
  };
  return lookup;
}
