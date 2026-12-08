# Database Design

**Status:** Proposed logical design; not yet a migration-ready schema  
**Database:** PostgreSQL  
**ORM:** Prisma

## 1. Principles

1. PostgreSQL is the authoritative store for durable business data.
2. Use normalized relational tables and explicit foreign keys.
3. Use UUID identifiers for externally referenced records.
4. Enforce invariants with database constraints wherever practical.
5. Use transactions for multi-record business operations.
6. Preserve historical records through status changes or archival rather than destructive deletion.
7. Treat attendance as multiple participation intervals, not one `is_present` flag.
8. Store secrets as hashes where verification is required; never store raw OTPs, refresh tokens or join codes.
9. Use timestamps consistently and store instants in UTC (`timestamptz`).
10. Define indexes from real query patterns and validate with `EXPLAIN ANALYZE`.

## 2. Logical domains and proposed tables

### Identity and access

| Table | Important fields | Purpose |
|---|---|---|
| `users` | `id`, `phone_e164`, `name`, `status`, timestamps | Account identity and lifecycle |
| `roles` | `id`, `name` | Role definitions |
| `user_roles` | `user_id`, `role_id`, assignment metadata | Many-to-many role assignment |
| `otp_challenges` | `id`, `phone_e164`, `code_hash`, `expires_at`, `attempt_count`, `consumed_at` | OTP lifecycle |
| `sessions` | `id`, `user_id`, `refresh_token_hash`, `expires_at`, `revoked_at` | Single active session |
| `devices` | `id`, `user_id`, device metadata, `revoked_at` | Device tracking and session context |

### Driving-school organization

| Table | Important fields | Purpose |
|---|---|---|
| `courses` | `id`, `name`, `status` | Theory course |
| `groups` | `id`, `course_id`, `name`, `status` | Class/batch |
| `enrollments` | `id`, `student_id`, `group_id`, `status` | Student group enrollment |
| `instructor_assignments` | `id`, `instructor_id`, `group_id`, `status` | Instructor teaching scope |

### Meetings and access

| Table | Important fields | Purpose |
|---|---|---|
| `meetings` | `id`, `title`, `group_id`, `instructor_id`, `status`, `starts_at`, `ends_at` | Meeting schedule and lifecycle |
| `meeting_access_codes` | `id`, `meeting_id`, `code_hash`, expiry, status, limits | Hashed admin-generated join codes |
| `meeting_access` | `id`, `meeting_id`, `user_id`, `access_status`, `granted_by` | Optional explicit user-level access/overrides |
| `meeting_restrictions` | `id`, `meeting_id`, `user_id`, reason, expiry | Meeting-specific bans/restrictions |

### Attendance

| Table | Important fields | Purpose |
|---|---|---|
| `attendance_sessions` | `id`, `meeting_id`, `user_id`, `joined_at`, `left_at`, source | Individual attendance intervals |
| `attendance_events` | provider event ID, event type, received/processed timestamps | Webhook deduplication and processing |
| `attendance_summaries` | meeting/user, total duration, eligibility result, calculated at | Optional materialized result for reporting |

### Platform operations

| Table | Important fields | Purpose |
|---|---|---|
| `notifications` | `id`, `user_id`, type, payload, status | In-app notification record |
| `notification_deliveries` | notification, channel, attempt, status, provider reference | Delivery history |
| `audit_logs` | actor, action, target, metadata, timestamp | Administrative history |
| `security_events` | actor/user, event type, metadata, timestamp | Security monitoring |
| `outbox_events` | event type, payload, status, attempts, available time | Reliable asynchronous event publication |

## 3. Important field and constraint guidance

### Users and phone numbers

- Normalize to E.164, e.g. `+8801XXXXXXXXX`.
- Enforce unique `phone_e164`.
- Do not use a phone number as the primary key.
- Consider whether phone-number changes require a separate verification workflow.

### Account lifecycle

Suggested values:

- `PENDING_APPROVAL`
- `ACTIVE`
- `REJECTED`
- `SUSPENDED`
- `DEACTIVATED`

OTP verification establishes control of the phone number; it does not approve the account. Keep registration approval history in an audit record, and consider storing `approved_by`, `approved_at`, `rejection_reason` or an account-review table if the product needs a durable review history.

### Roles

Use `roles` and `user_roles` rather than a single role column unless the product owner confirms exactly one role per user. Role names should be controlled values such as `STUDENT`, `INSTRUCTOR`, and `ADMIN`.

### Sessions

Enforce one active session per user. A partial unique index can enforce this invariant:

```sql
CREATE UNIQUE INDEX one_active_session_per_user
ON sessions (user_id)
WHERE revoked_at IS NULL;
```

Expired sessions should be treated as inactive by application logic and cleaned up or marked revoked. If the index is used, the login transaction must atomically retire/expire an old record only when policy permits; current confirmed policy is to reject a new login while a still-active session exists.

Store only a hash of the refresh token. Do not store the raw token.

### Enrollments and instructor assignments

- Add foreign keys to users and groups.
- Enforce one applicable active enrollment per student/group.
- Enforce one applicable active instructor assignment per instructor/group, if duplicate active assignments are not meaningful.
- Keep status and history rather than deleting assignments that are referenced by past meetings.

### Meetings

- Enforce `ends_at > starts_at` for scheduled meetings.
- Use explicit lifecycle states, for example `SCHEDULED`, `LIVE`, `ENDED`, `CANCELLED`.
- Validate state transitions in the service layer and, where appropriate, with database constraints.
- Store the meeting's group and responsible instructor.
- Confirm whether one meeting may target more than one group before changing this model.

### Join codes

- Generate high-entropy random codes.
- Store only a cryptographic hash of the code.
- Store expiry, active/revoked status, creator and optional usage policy.
- Never log or expose the stored hash.
- Do not assume single-use or reusable behavior until the product owner decides it.
- Validate account approval, meeting state and any enrollment/meeting policy in addition to code possession.

### Attendance

A participant may disconnect and reconnect multiple times. Each valid connection interval should be represented independently. Calculate total eligible duration from intervals, applying the approved overlap and grace-period rules.

Use unique provider event IDs for deduplication. A provider event should not create duplicate intervals if delivered more than once.

## 4. Suggested indexes

These are starting points, not a substitute for query-plan analysis.

```sql
CREATE UNIQUE INDEX users_phone_e164_uq ON users (phone_e164);

CREATE INDEX enrollments_student_status_idx
ON enrollments (student_id, status);

CREATE INDEX enrollments_group_status_idx
ON enrollments (group_id, status);

CREATE INDEX meetings_group_start_idx
ON meetings (group_id, starts_at);

CREATE INDEX meetings_instructor_start_idx
ON meetings (instructor_id, starts_at);

CREATE INDEX attendance_meeting_user_idx
ON attendance_sessions (meeting_id, user_id);

CREATE INDEX notifications_user_created_idx
ON notifications (user_id, created_at DESC);

CREATE UNIQUE INDEX attendance_events_provider_event_uq
ON attendance_events (provider_event_id);
```

Add partial indexes for active records where they materially improve common queries.

## 5. Transaction boundaries

Examples:

- OTP verification: consume challenge and create/update pending account in one transaction where appropriate.
- Admin approval: update account status and write audit/outbox records in one transaction.
- Meeting creation: create meeting, join-code record and outbox event in one transaction.
- Meeting cancellation: update meeting state and write notification outbox event in one transaction.
- Webhook processing: deduplicate event, update attendance interval and mark event processed atomically.
- Login: verify account/session state and create session atomically, with a uniqueness constraint protecting concurrency.

## 6. Data lifecycle and privacy

- Preserve audit and attendance history according to a documented retention policy.
- Use deactivation/archival for important records.
- Define retention and deletion policies for OTP challenges, sessions, device metadata, security events and notification payloads.
- Minimize device metadata and avoid collecting unnecessary identifiers.
- Back up PostgreSQL and test restoration.
- Restrict production database access using least-privilege credentials.

## 7. Decisions still required

- Whether instructors/admins also follow the same one-session rule (the current product statement says one session per user, so this document assumes yes).
- Whether a student can be enrolled in multiple groups simultaneously.
- Whether a meeting can target multiple groups.
- Join-code reuse, expiry, rotation and usage limits.
- Attendance threshold, rounding, overlap and grace-period rules.
- Data retention periods and account deletion policy.
