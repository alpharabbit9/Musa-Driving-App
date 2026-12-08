# Entity Relationship Diagram (ERD)

**Status:** Logical ERD proposal  
**Note:** This is a conceptual model to guide schema implementation. Confirm unresolved cardinalities before migrations.

## 1. Core ERD

```mermaid
erDiagram
  USERS ||--o{ USER_ROLES : has
  ROLES ||--o{ USER_ROLES : assigned
  USERS ||--o{ SESSIONS : owns
  USERS ||--o{ DEVICES : registers
  USERS ||--o{ ENROLLMENTS : enrolls
  COURSES ||--o{ GROUPS : contains
  GROUPS ||--o{ ENROLLMENTS : includes
  USERS ||--o{ INSTRUCTOR_ASSIGNMENTS : receives
  GROUPS ||--o{ INSTRUCTOR_ASSIGNMENTS : taught_by
  GROUPS ||--o{ MEETINGS : schedules
  USERS ||--o{ MEETINGS : instructs
  MEETINGS ||--o{ MEETING_ACCESS_CODES : protected_by
  MEETINGS ||--o{ MEETING_ACCESS : grants
  USERS ||--o{ MEETING_ACCESS : receives
  MEETINGS ||--o{ MEETING_RESTRICTIONS : restricts
  USERS ||--o{ MEETING_RESTRICTIONS : subject
  MEETINGS ||--o{ ATTENDANCE_SESSIONS : records
  USERS ||--o{ ATTENDANCE_SESSIONS : participates
  MEETINGS ||--o{ ATTENDANCE_EVENTS : receives
  USERS ||--o{ NOTIFICATIONS : receives
  USERS ||--o{ AUDIT_LOGS : acts
  USERS ||--o{ SECURITY_EVENTS : associated
```

## 2. Entity summaries

| Entity | Primary responsibility |
|---|---|
| `users` | Identity, phone number and account status |
| `roles` | Available platform roles |
| `user_roles` | User-to-role assignments |
| `otp_challenges` | OTP issue, expiry, attempts and consumption |
| `sessions` | The user's single active authenticated session |
| `devices` | Device metadata associated with account activity |
| `courses` | Theory-course catalog |
| `groups` | Course batches/classes |
| `enrollments` | Student membership in a group |
| `instructor_assignments` | Instructor's authorized group scope |
| `meetings` | Scheduled or instant online meeting |
| `meeting_access_codes` | Hashed join credentials created by an administrator |
| `meeting_access` | Optional explicit participant access |
| `meeting_restrictions` | Meeting-specific restrictions or bans |
| `attendance_sessions` | Individual participation intervals |
| `attendance_events` | Provider event processing and deduplication |
| `notifications` | In-app notification records |
| `notification_deliveries` | Channel-specific delivery attempts |
| `audit_logs` | Administrative and sensitive business actions |
| `security_events` | Security-relevant events |
| `outbox_events` | Durable events awaiting asynchronous processing |

## 3. Relationship rules

- A user can hold multiple roles unless product policy is changed.
- A course contains one or more groups; a group belongs to one course in this initial model.
- A student can have enrollments in groups; active uniqueness rules should prevent duplicate active enrollment in the same group.
- Instructor assignments scope instructors to groups.
- A meeting belongs to a group and has a responsible instructor in the initial model.
- A meeting may have one or more join-code records over time to support rotation/revocation.
- A meeting has many attendance intervals, including multiple intervals for the same participant.
- Provider events may be retried; provider event identity must be unique.
- Audit records should preserve actor and target references without making historical records depend on mutable display names.

## 4. Modeling cautions

1. Do not collapse roles, enrollment and instructor assignment into one field.
2. Do not treat a join code as proof of student approval or enrollment.
3. Do not store only one attendance row per meeting/user if reconnects are possible.
4. Do not infer attendance from a current participant list after the meeting ends.
5. If meetings can target multiple groups, introduce a `meeting_groups` join table rather than overloading `meetings.group_id`.
6. If a student can have multiple independent registrations or review attempts, model that explicitly rather than overwriting account status without history.

## 5. Attendance eligibility

An optional `attendance_summaries` table can store a calculated result, but interval records remain the evidence. The minimum percentage is a configurable business rule and must be approved before production use.
