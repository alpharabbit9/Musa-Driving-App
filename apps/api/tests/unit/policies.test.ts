import { describe, expect, it } from 'vitest';
import {
  canListGroupEnrollments,
  canManageCourses,
  canTeachGroup,
  canViewGroup,
  visibleCoursesWhere,
  visibleGroupsWhere,
} from '../../src/modules/groups/groups.policy.js';
import {
  canCreateMeetingForGroup,
  canManageMeeting,
  canViewMeeting,
  visibleMeetingsWhere,
} from '../../src/modules/meetings/meetings.policy.js';
import { canManageUsers, canViewUser } from '../../src/modules/users/users.policy.js';
import { authContext, fakeScope } from '../helpers/auth.js';

const INSTRUCTOR_A = '01936b2e-0000-7000-8000-00000000000a';
const INSTRUCTOR_B = '01936b2e-0000-7000-8000-00000000000b';
const STUDENT = '01936b2e-0000-7000-8000-000000000051';
const OTHER_STUDENT = '01936b2e-0000-7000-8000-000000000052';
const ADMIN = '01936b2e-0000-7000-8000-0000000000ad';
const GROUP_A = '01936b2e-0000-7000-8000-0000000000a1';
const GROUP_B = '01936b2e-0000-7000-8000-0000000000b1';
const MEETING_A = { id: '01936b2e-0000-7000-8000-0000000000e1', groupId: GROUP_A };
const MEETING_B = { id: '01936b2e-0000-7000-8000-0000000000e2', groupId: GROUP_B };

const scope = fakeScope({
  assignments: [
    [INSTRUCTOR_A, GROUP_A],
    [INSTRUCTOR_B, GROUP_B],
  ],
  enrollments: [[STUDENT, GROUP_A]],
  meetingAccess: [[OTHER_STUDENT, MEETING_B.id]],
});

const admin = authContext({ userId: ADMIN, roles: ['ADMIN'] });
const instructorA = authContext({ userId: INSTRUCTOR_A, roles: ['INSTRUCTOR'] });
const instructorB = authContext({ userId: INSTRUCTOR_B, roles: ['INSTRUCTOR'] });
const student = authContext({ userId: STUDENT, roles: ['STUDENT'] });
const otherStudent = authContext({ userId: OTHER_STUDENT, roles: ['STUDENT'] });
const noRoles = authContext({ userId: STUDENT, roles: [] });

describe('groups policy', () => {
  it('only admins manage courses, groups, enrollments and assignments', () => {
    expect(canManageCourses(admin)).toBe(true);
    expect(canManageCourses(instructorA)).toBe(false);
    expect(canManageCourses(student)).toBe(false);
  });

  it('instructors teach only groups they are assigned to (AUTHORIZATION §4)', async () => {
    expect(await canTeachGroup(instructorA, GROUP_A, scope)).toBe(true);
    expect(await canTeachGroup(instructorA, GROUP_B, scope)).toBe(false);
    expect(await canTeachGroup(instructorB, GROUP_A, scope)).toBe(false);
  });

  it('admins pass every instructor-scope check without an assignment (D5)', async () => {
    expect(await canTeachGroup(admin, GROUP_A, scope)).toBe(true);
    expect(await canTeachGroup(admin, GROUP_B, scope)).toBe(true);
    expect(await canListGroupEnrollments(admin, GROUP_B, scope)).toBe(true);
  });

  it('students see only groups they are enrolled in, and never the enrollment list', async () => {
    expect(await canViewGroup(student, GROUP_A, scope)).toBe(true);
    expect(await canViewGroup(student, GROUP_B, scope)).toBe(false);
    expect(await canListGroupEnrollments(student, GROUP_A, scope)).toBe(false);
  });

  it('an enrollment row does not help someone without the STUDENT role', async () => {
    const enrolledInstructor = authContext({ userId: STUDENT, roles: ['INSTRUCTOR'] });
    expect(await canViewGroup(enrolledInstructor, GROUP_A, scope)).toBe(false);
  });

  it('denies by default when the caller has no role', async () => {
    expect(await canViewGroup(noRoles, GROUP_A, scope)).toBe(false);
    expect(await canTeachGroup(noRoles, GROUP_A, scope)).toBe(false);
  });

  it('builds list filters from the caller, applied before pagination', () => {
    expect(visibleGroupsWhere(admin)).toEqual({});
    expect(visibleGroupsWhere(instructorA)).toEqual({
      OR: [{ assignments: { some: { instructorId: INSTRUCTOR_A, status: 'ACTIVE' } } }],
    });
    expect(visibleGroupsWhere(student)).toEqual({
      OR: [{ enrollments: { some: { studentId: STUDENT, status: 'ACTIVE' } } }],
    });
    expect(visibleGroupsWhere(noRoles)).toEqual({ id: { in: [] } });
    expect(visibleCoursesWhere(student)).toEqual({ groups: { some: visibleGroupsWhere(student) } });
  });
});

describe('meetings policy', () => {
  it('scope comes from the meeting’s group, not from who hosts it', async () => {
    expect(await canManageMeeting(instructorA, MEETING_A, scope)).toBe(true);
    // Instructor A cannot edit instructor B's meeting (AUTHORIZATION §4 example).
    expect(await canManageMeeting(instructorA, MEETING_B, scope)).toBe(false);
    expect(await canCreateMeetingForGroup(instructorA, GROUP_B, scope)).toBe(false);
  });

  it('admins manage every meeting (D5)', async () => {
    expect(await canManageMeeting(admin, MEETING_B, scope)).toBe(true);
    expect(await canCreateMeetingForGroup(admin, GROUP_B, scope)).toBe(true);
  });

  it('students see meetings of their groups, or with explicit access, and manage none', async () => {
    expect(await canViewMeeting(student, MEETING_A, scope)).toBe(true);
    expect(await canViewMeeting(student, MEETING_B, scope)).toBe(false);
    expect(await canViewMeeting(otherStudent, MEETING_B, scope)).toBe(true);
    expect(await canManageMeeting(student, MEETING_A, scope)).toBe(false);
  });

  it('builds the visible-meetings filter', () => {
    expect(visibleMeetingsWhere(admin)).toEqual({});
    expect(visibleMeetingsWhere(noRoles)).toEqual({ id: { in: [] } });
    expect(visibleMeetingsWhere(student)).toEqual({
      OR: [
        { group: visibleGroupsWhere(student) },
        { access: { some: { userId: STUDENT, status: 'GRANTED' } } },
      ],
    });
    // Instructors see meetings of their groups only; no explicit-access branch.
    expect(visibleMeetingsWhere(instructorA)).toEqual({
      OR: [{ group: visibleGroupsWhere(instructorA) }],
    });
  });
});

describe('users policy', () => {
  it('anyone reads their own account; only admins read or manage others', () => {
    expect(canViewUser(student, STUDENT)).toBe(true);
    expect(canViewUser(student, OTHER_STUDENT)).toBe(false);
    expect(canViewUser(instructorA, STUDENT)).toBe(false);
    expect(canViewUser(admin, STUDENT)).toBe(true);
    expect(canManageUsers(admin)).toBe(true);
    expect(canManageUsers(instructorA)).toBe(false);
  });
});
