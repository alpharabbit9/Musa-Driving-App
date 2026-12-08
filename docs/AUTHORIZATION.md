# Authorization

## 1. Purpose

Authentication answers **who is signed in**. Authorization answers **what that user may do**. Meeting authorization answers **whether that user may enter this particular meeting**.

All authorization decisions must be enforced by the backend. Frontend route guards are useful for user experience but are not a security boundary.

## 2. Authorization model

Use a combination of:

- Role-Based Access Control (RBAC): broad capabilities based on roles.
- Resource-level authorization: ownership, group assignment, enrollment and resource state.
- Account-state checks: only active approved accounts may access protected platform functionality.
- Meeting-specific checks: join-code validation, meeting status, restrictions and capacity.

## 3. Initial roles

| Role | Typical scope |
|---|---|
| `STUDENT` | View own learning information and join eligible meetings |
| `INSTRUCTOR` | Manage assigned groups and meetings within assigned scope |
| `ADMIN` | Manage users, approvals, courses, groups, assignments and meetings |

A user may hold more than one role unless the product owner explicitly decides otherwise. Avoid assuming one user equals one role.

## 4. Resource authorization examples

An instructor role alone does not authorize access to every instructor's groups.

Example:

- Instructor A is assigned to Group A.
- Instructor B is assigned to Group B.
- Both have the `INSTRUCTOR` role.
- Instructor A cannot edit Instructor B's meeting because A has no assignment for that meeting's group.

Illustrative policy:

```ts
async function canManageMeeting(userId: string, meetingId: string) {
  const meeting = await prisma.meeting.findUnique({
    where: { id: meetingId },
    select: { groupId: true, instructorId: true },
  });

  if (!meeting) return false;

  const assignment = await prisma.instructorAssignment.findFirst({
    where: {
      instructorId: userId,
      groupId: meeting.groupId,
      status: "ACTIVE",
    },
  });

  return Boolean(assignment);
}
```

Production policy must also verify active account state, role, meeting state and the specific action. If meeting ownership is an additional rule, enforce it explicitly.

## 5. Student access

A student may access protected course and meeting data only when:

1. The account is `ACTIVE`.
2. The session is valid and not revoked.
3. The student has an applicable active enrollment or explicit approved access.
4. The resource is available to that student.
5. Any meeting-specific restrictions are satisfied.

A join code must not bypass the account approval check.

## 6. Admin access

Administrative operations should require explicit admin permission and be audited. High-impact operations include:

- Approving/rejecting registrations.
- Suspending/deactivating users.
- Assigning roles.
- Creating or cancelling meetings.
- Creating, revoking or rotating join codes.
- Managing instructor assignments.
- Reviewing attendance overrides or corrections.

Consider step-up authentication for especially sensitive administrative actions if the threat model warrants it.

## 7. Meeting authorization sequence

Before issuing a LiveKit token, the API must:

1. Authenticate the user and validate the active session.
2. Verify the account is `ACTIVE`.
3. Load the target meeting from PostgreSQL.
4. Verify meeting state and time/access policy.
5. Validate the join code according to its configured lifecycle.
6. Verify applicable enrollment or explicit meeting access.
7. Check meeting restrictions/bans.
8. Enforce meeting capacity.
9. Derive participant identity and permitted media capabilities server-side.
10. Issue a short-lived LiveKit token for the server-selected room and identity.

Never accept a client-selected room name, identity, role or publish permissions as authoritative.

## 8. Authorization testing

Automate tests for:

- Pending student attempting to list courses.
- Student attempting to view another student's private data.
- Instructor attempting to edit a meeting outside their assigned group.
- Instructor attempting to issue admin-level actions.
- Suspended user attempting to join a meeting.
- User with a valid code but no approved account.
- User with a valid code for a different meeting.
- Banned participant attempting to rejoin.
- Revoked session attempting to obtain a LiveKit token.
- Capacity limit reached.

Use deny-by-default behavior for unknown roles, missing assignments and missing resources.
