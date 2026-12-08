# Technical Specification --- Online Meeting & Learning Platform

**Document:** `techspec.md`\
**Status:** Implementation baseline for Claude Code\
**Product:** Private company-managed online meeting and learning
platform\
**Platforms:** Web, Android, iOS\
**Primary users:** Students/participants, instructors, administrators

> This specification is based on the client-facing proposal, with
> phone-number registration replacing email-based registration. Where
> the client has not made a final decision, this document records a
> provisional assumption. Claude Code must not silently turn assumptions
> into confirmed requirements.

------------------------------------------------------------------------

## 1. Instructions for Claude Code

1.  Read this file completely before writing or modifying code.
2.  Inspect the existing repository before proposing changes. Preserve
    existing working code unless a change is justified.
3.  Do not implement the entire product in one pass. Work phase-by-phase
    as defined in Section 17.
4.  Before each phase, state the files/modules to be changed, the
    acceptance criteria, and any unresolved dependency.
5.  Do not invent requirements, credentials, environment values,
    provider capabilities, or production configuration.
6.  Use official, current documentation for third-party SDKs. In
    particular, verify LiveKit Flutter and JavaScript SDK APIs before
    implementing meeting functionality.
7.  Do not expose secrets in client applications, source control, logs,
    API responses, or generated documentation.
8.  Write tests for business rules and security-sensitive behavior. Do
    not claim a feature is complete unless its tests pass or the missing
    test is explicitly reported.
9.  Keep web, mobile, backend, and meeting-provider responsibilities
    separated.
10. If a requirement conflicts with this specification or cannot be
    implemented safely, stop and explain the conflict instead of
    guessing.

## 2. Product scope

### 2.1 Product goal

Provide the company with a private online meeting and learning platform
for classes, training sessions, presentations, and group communication.
Students can join approved meetings through a browser or mobile
application. Instructors manage sessions and participants.
Administrators manage users, courses, access, and platform activity.

### 2.2 Confirmed functional requirements

-   Web application and Android/iOS mobile applications.
-   Phone-number-based registration and verification; email is not the
    registration identifier.
-   Accounts must be approved/created by the company or an authorized
    administrator.
-   Roles: student, instructor, administrator.
-   Students can view and join meetings they are authorized to attend.
-   Instructors/admins can create instant and scheduled meetings.
-   Meetings support audio, video, screen sharing, participant list, and
    chat.
-   Instructor controls include mute, remove, restrict media/screen
    sharing, waiting room/admission where enabled, lock meeting, and end
    meeting.
-   Admins manage accounts, courses/batches/groups, instructor
    assignments, account suspension, devices, meetings, attendance, and
    activity records.
-   Meeting links do not bypass account approval or course/group
    authorization.
-   Attendance records include join/leave times and duration.
-   Target capacity: 100--150 participants in a single meeting, subject
    to realistic performance testing.
-   Mobile installation is optional for meeting attendance; supported
    web browsers must be able to join.
-   Account/device policy includes a proposed one-registered-device
    restriction; exact cross-platform semantics require client
    confirmation.
-   Notifications may include meeting reminders, changes/cancellations,
    announcements, and security/account events.
-   Recording, playback, downloadable reports, co-hosts, learning
    materials, advanced analytics, and integrations are optional scope
    pending client approval.

### 2.3 Explicitly out of scope until approved

-   Payments or subscriptions.
-   Public self-service account registration without approval.
-   Recording and playback.
-   AI meeting summaries or transcription.
-   LMS content authoring, quizzes, grading, or certificates.
-   External calendar integrations.
-   Multi-tenant SaaS support for unrelated companies.
-   End-to-end encryption unless separately designed and approved.
-   Guaranteed capacity or availability beyond tested service limits.

## 3. Architecture

### 3.1 High-level components

-   **Flutter mobile app:** Android and iOS user experience.
-   **Next.js web app:** browser experience for students, instructors,
    and administrators.
-   **Express API:** business rules, identity, authorization,
    scheduling, attendance, administration, notifications, and meeting
    token issuance.
-   **PostgreSQL:** authoritative relational data store.
-   **Prisma:** ORM, schema, and migrations.
-   **LiveKit:** real-time audio/video, media tracks, and screen
    sharing. Use LiveKit Cloud provisionally for the first production
    release unless the client chooses self-hosting.
-   **Redis:** optional initially; add for distributed rate limiting,
    job coordination, caching, or Socket.IO scaling when required.
-   **Object storage:** S3-compatible storage (Cloudflare R2 or AWS S3)
    for approved files/recordings only. Do not implement recording until
    approved.
-   **Push notifications:** FCM for Android and APNs delivery for iOS,
    with FCM as the application integration where appropriate.
-   **Background jobs:** queue-backed worker for reminders and retries
    if needed; do not make scheduled notifications depend on an
    in-process timer in a single API instance.

### 3.2 Communication paths

-   Web/mobile → Express API over HTTPS.
-   Web/mobile → LiveKit using a short-lived server-issued access token.
-   Express API → PostgreSQL through Prisma.
-   Express API → LiveKit server API using server-only credentials.
-   Express API/worker → SMS provider for OTP and notification provider
    for push.
-   Web/mobile must never contain LiveKit API secrets or privileged
    server credentials.

### 3.3 Meeting-provider boundaries

LiveKit handles media transport and room/participant media operations.
The application backend remains authoritative for: - Whether a user
account is active and approved. - Course/group membership. - Meeting
access policy and schedule. - Which roles may create, start, lock, or
end meetings. - Which users may publish camera, microphone, or
screen-share tracks. - Attendance and administrative audit records.

Never trust a client-supplied role, user ID, room name, or permission
claim. The backend must derive identity and grants from authenticated
server-side records.

## 4. Technology stack

Use supported, mutually compatible stable releases at implementation
time. Pin versions in lockfiles and document upgrades.

### 4.1 Mobile

-   Flutter / Dart.
-   Material 3 primitives with a custom design system; do not use a
    generic template as the final UI.
-   Riverpod for state management and dependency injection.
-   GoRouter for navigation and route guards.
-   Dio for HTTP networking.
-   Freezed and `json_serializable` for immutable models and JSON
    mapping, where useful.
-   `flutter_secure_storage` for sensitive token storage.
-   `livekit_client` for meeting media.
-   Firebase Cloud Messaging for push notifications.
-   Local notification package only if local scheduling/display is
    needed.
-   Flutter Test and Integration Test for automated tests.

Keep feature code organized by domain. Avoid putting API calls, business
rules, and meeting state directly in widgets.

### 4.2 Web

-   Next.js with TypeScript.
-   Tailwind CSS.
-   shadcn/ui for accessible base components, customized to the product
    design.
-   TanStack Query for server state and API caching.
-   React Hook Form + Zod for forms.
-   LiveKit JavaScript client SDK for meeting media.
-   Socket.IO client only for application events not already provided by
    LiveKit.
-   Playwright for browser end-to-end tests.

### 4.3 Backend

-   Node.js LTS and TypeScript.
-   Express.js.
-   PostgreSQL.
-   Prisma ORM and Prisma migrations.
-   Zod for request/environment validation.
-   OpenAPI 3.1 for API documentation and contract.
-   Pino for structured logging with redaction.
-   Socket.IO only where application-level bidirectional events are
    required.
-   Redis and a queue (for example BullMQ) only when background jobs or
    multi-instance coordination are needed.
-   Jest or Vitest for unit/integration tests; Supertest for HTTP tests.

### 4.4 Infrastructure and operations

-   Docker and Docker Compose for local development.
-   GitHub Actions for lint, typecheck, tests, and build.
-   Managed PostgreSQL with automated backups and restore testing.
-   LiveKit Cloud provisionally; verify region, capacity, pricing, and
    feature support with the client.
-   Managed Redis only when introduced.
-   S3-compatible object storage only for approved file features.
-   Sentry or equivalent error monitoring, configured to avoid sensitive
    data.
-   Uptime and health monitoring.
-   HTTPS, managed secrets, and environment-specific configuration.

## 5. Repository layout

Use a monorepo unless the existing repository has a sound reason not to.

``` text
meeting-platform/
  apps/
    api/                 # Express + TypeScript
    web/                 # Next.js
    mobile/              # Flutter
    worker/              # Optional background worker
  packages/
    api-contract/         # OpenAPI spec and generated clients/types
    shared-config/        # Shared TS lint/format configuration
  infra/
    docker/
    deployment/
  docs/
    techspec.md
    architecture.md
    database.md
    api.md
    security.md
    decisions/
  docker-compose.yml
  README.md
```

Do not attempt to share UI components between Flutter and Next.js. Share
the API contract and, where practical, generated types. Keep
Flutter/Dart dependencies in the Flutter app and JavaScript dependencies
in the Node workspaces.

## 6. Identity, authentication, and authorization

### 6.1 Registration and account lifecycle

Phone number is the login identifier. Normalize phone numbers to E.164
format. Bangladesh numbers are expected, but do not hardcode
Bangladesh-only validation unless the client confirms that the platform
is restricted to Bangladesh.

Suggested account states: - `INVITED` --- created by an authorized
administrator, not yet verified. - `PENDING_APPROVAL` --- phone verified
but awaiting approval, if self-registration is enabled. - `ACTIVE` ---
verified and approved. - `SUSPENDED` --- blocked by administrator. -
`DEACTIVATED` --- disabled account.

The client must confirm whether students can initiate registration or
whether administrators exclusively create/invite accounts. Until
confirmed, implement administrator-created/invited accounts as the
default and do not expose open registration.

### 6.2 OTP requirements

-   OTP must expire after a short configurable interval.
-   Store only a secure hash of the OTP where custom OTP handling is
    used.
-   Enforce attempt limits, resend cooldowns, per-phone and per-IP rate
    limits.
-   Avoid revealing whether a phone number is registered in public
    responses.
-   Invalidate OTP after successful use.
-   Use a vetted SMS/authentication provider where feasible.
-   Never log OTP values.
-   Provide secure account recovery and phone-number-change procedures;
    require re-verification and appropriate administrator review.

Provider selection and Bangladesh SMS availability/cost must be
confirmed before production.

### 6.3 Session/token policy

Choose and document one coherent approach before implementation: -
Short-lived access token plus rotating refresh token, or - Secure
server-managed sessions.

For mobile, store credentials in platform secure storage. For web,
prefer secure, HttpOnly, SameSite cookies for refresh/session
credentials; avoid storing long-lived credentials in localStorage.

Implement logout, refresh-token rotation/revocation, session/device
listing, and account suspension enforcement. Do not invent token
lifetimes; make them configurable and document chosen values.

### 6.4 Roles and permissions

Roles: - `STUDENT` - `INSTRUCTOR` - `ADMIN`

Use server-side authorization checks for every protected route and
action. A role alone is insufficient: instructors must be scoped to
assigned courses/groups and meetings they manage.

Example policy: - Student: view own profile, permitted courses,
permitted meetings; join authorized meeting; use participant features
allowed by meeting policy. - Instructor: create/manage meetings for
assigned courses/groups; moderate participants in their meetings; view
relevant attendance. - Admin: manage users, roles, courses, groups,
instructor assignments, meetings, device policy, platform settings, and
audit records.

Do not rely on hidden UI controls as security. API authorization is
mandatory.

## 7. Device policy

The proposal suggests one registered device per account. This requires
client clarification: - Does it mean one mobile device only, or one
active session across web and mobile? - Can a student use a laptop
browser and mobile app at the same time? - Who can reset a device
registration? - What is the recovery process for lost/replaced devices?

Until clarified, implement device/session tracking but do not enforce a
global one-device restriction that may block legitimate browser use.
Device identifiers are not a perfect proof of identity; treat them as a
policy signal, not sole authentication.

## 8. Meeting lifecycle and media

### 8.1 Meeting states

Suggested states: - `SCHEDULED` - `LIVE` - `ENDED` - `CANCELLED`

Define permitted transitions and enforce them in the backend. An
instructor/admin may start an instant meeting or start a scheduled
meeting within the approved policy. A meeting link does not itself
authorize entry.

### 8.2 Join flow

1.  User authenticates.
2.  Client requests meeting details and join eligibility from the API.
3.  API verifies account state, meeting state/time, course/group access,
    and restrictions.
4.  If waiting room is enabled, user enters waiting state until
    admitted.
5.  API issues a short-lived LiveKit token with least-privilege grants
    and the correct room identity.
6.  Client connects to LiveKit.
7.  Attendance is recorded using trusted server-side events/webhooks
    where available, with idempotency and reconciliation.
8.  On disconnect/leave, attendance segment is closed; reconnects must
    not create duplicate attendance records.

Do not expose the LiveKit API secret. Do not let the client choose
arbitrary room names or grants.

### 8.3 Meeting controls

Implement according to provider capabilities and verify exact SDK
APIs: - Microphone and camera on/off. - Camera/microphone permission and
device error states. - Screen sharing where supported by platform. -
Participant list and active speaker/layout. - Chat (meeting-wide;
private chat only if client confirms). - Raise hand and reactions if
approved. - Instructor mute/remove/restrict publishing. - Waiting
room/admit if enabled. - Lock meeting and end for all. - Reconnection
and connection-quality states.

Mobile OS limitations apply, particularly screen capture, background
behavior, and iOS broadcast-extension requirements. Document supported
behavior by platform; do not promise identical capabilities without
testing.

### 8.4 Capacity and quality

The 100--150 participant target is a requirement to validate, not a
guaranteed result. Define a test profile with: - Number of
participants. - Expected camera publishers and subscribers. - Audio-only
vs video configuration. - Screen-share usage. - Number of concurrent
rooms. - Supported devices/network conditions.

Prefer an instructor-focused layout and avoid subscribing to every video
stream when unnecessary. Perform load and real-device tests before
making capacity claims.

## 9. Database model

Use UUIDs (or another consistent opaque identifier) for primary keys.
Use UTC timestamps in storage and convert to local time in clients. Add
indexes and constraints based on query patterns. Exact schema is to be
refined in a separate database design document.

Core entities:

-   `User`: id, phone_e164, display_name, status, created_at,
    updated_at.
-   `Role` / user-role mapping: role assignments and scope.
-   `Course`: id, name, status.
-   `Group` or `Batch`: id, course_id, name, status.
-   `Enrollment`: user_id, group_id, status.
-   `InstructorAssignment`: instructor_id, group_id/course_id, scope.
-   `Meeting`: id, title, description, group/course, instructor,
    start/end, status, settings, provider room reference.
-   `MeetingAccess`: explicit invited/allowed users if needed.
-   `AttendanceSession`: meeting_id, user_id, joined_at, left_at,
    duration, source/event identifiers.
-   `DeviceSession`: user_id, device metadata, session state,
    last_seen_at, revoked_at.
-   `Notification`: recipient, type, payload metadata, delivery state.
-   `AuditLog`: actor, action, target, timestamp, safe metadata.
-   `RefreshToken` or session table, if applicable.
-   `OtpChallenge`, only if custom OTP is implemented; store hashed
    challenge data and expiry.

Database rules: - Unique normalized phone number. - Foreign keys for all
relationships. - Use transactions for multi-record operations. - Prevent
duplicate enrollment and duplicate attendance event processing. - Use
soft deletion/deactivation where audit history must remain. - Never
store raw OTPs, access tokens, refresh tokens, or provider secrets. -
Keep audit records append-only for ordinary application roles.

## 10. API design

Use versioned REST endpoints under `/api/v1`. All request bodies and
query parameters must be validated. Return consistent error structures
and use appropriate HTTP status codes.

Suggested endpoint groups (final names may be refined in OpenAPI):

### Authentication

-   `POST /auth/otp/request`
-   `POST /auth/otp/verify`
-   `POST /auth/refresh`
-   `POST /auth/logout`
-   `GET /auth/sessions`
-   `DELETE /auth/sessions/:sessionId`

### Current user

-   `GET /me`
-   `PATCH /me`
-   `GET /me/courses`
-   `GET /me/meetings`

### Courses and groups

-   `GET /courses`
-   `GET /courses/:courseId`
-   Admin CRUD for courses/groups/enrollments/instructor assignments.

### Meetings

-   `POST /meetings` --- authorized instructor/admin.
-   `GET /meetings/:meetingId`
-   `PATCH /meetings/:meetingId`
-   `POST /meetings/:meetingId/start`
-   `POST /meetings/:meetingId/join-token`
-   `POST /meetings/:meetingId/leave` --- advisory client event;
    reconcile with provider/server events.
-   `POST /meetings/:meetingId/end`
-   `POST /meetings/:meetingId/cancel`

### Moderation

-   Admit/deny waiting participant.
-   Mute/remove participant.
-   Restrict publishing.
-   Lock/unlock meeting.
-   End meeting for all.

### Attendance

-   `GET /meetings/:meetingId/attendance`
-   Admin/instructor-scoped attendance reports.

### Administration

-   User CRUD/status changes.
-   Course/group/enrollment management.
-   Device/session management.
-   Platform settings and audit log queries.

### Provider webhooks

-   Dedicated webhook endpoint with signature verification, replay
    protection, idempotency, and strict event validation.
-   Do not trust unsigned webhook payloads.
-   Store provider event IDs to prevent duplicate processing.

Document every endpoint, role/scope requirement, request/response
schema, error, and idempotency behavior in OpenAPI.

## 11. Real-time application events

Use LiveKit data/participant events for meeting-level features where
appropriate. Use Socket.IO only for application-level updates that
require it, such as: - Meeting schedule/status updates in dashboards. -
Administrative changes. - Notification delivery events. - Waiting-room
state if not adequately covered by provider events.

If Socket.IO is deployed across multiple API instances, configure an
appropriate shared adapter (typically Redis) and verify authorization
for every socket connection and room subscription. Do not create a
second media/signaling system.

## 12. Notifications and background work

Notification categories: - Upcoming meeting reminders. - Meeting
rescheduled/cancelled. - Account approval/suspension/security notices. -
Course/group announcements.

Use a durable queue for scheduled reminders and retries when needed.
Jobs must be idempotent. Respect notification preferences and avoid
sending duplicate reminders. Push payloads must not contain sensitive
meeting credentials or private user data.

## 13. Security and privacy requirements

-   HTTPS in all non-local environments.
-   Secure headers and appropriate CORS allowlists.
-   Validate and normalize all inputs.
-   Rate-limit OTP, authentication, join-token, and sensitive
    administrative endpoints.
-   Apply least privilege to database users and provider credentials.
-   Keep secrets in deployment secret storage/environment configuration,
    never in source control.
-   Verify webhook signatures and prevent replay/duplicate processing.
-   Use short-lived, least-privilege meeting tokens.
-   Re-check account status and meeting authorization at join time.
-   Enforce role and resource scope on the server.
-   Record security-relevant actions in audit logs.
-   Redact phone numbers, tokens, OTPs, and personal data from logs.
-   Use dependency scanning and keep dependencies patched.
-   Define backup, retention, deletion, and incident-response policies
    with the client.
-   Recording must remain disabled until consent, access, retention, and
    legal requirements are approved.
-   Do not claim that meeting links or device IDs alone prevent
    unauthorized access.

## 14. UI/UX requirements

-   Build a consistent design system across web and mobile, adapted to
    each platform.
-   Provide loading, empty, error, offline, permission-denied, and
    reconnecting states.
-   Support responsive web layouts and common mobile screen sizes.
-   Ensure accessible contrast, touch targets, labels, and keyboard
    navigation on web.
-   Keep meeting controls clear and usable during calls.
-   Avoid rendering every participant video at once by default for large
    meetings.
-   Do not use placeholder screens or fake data in production flows.
-   Use realistic seeded development data only in local/test
    environments.
-   Keep user-facing copy understandable to non-technical students and
    instructors.

## 15. Testing and quality gates

### Backend

-   Unit tests for authorization, meeting lifecycle, attendance, and
    account states.
-   API integration tests using a test database.
-   Test unauthorized, suspended, wrong-course, expired-token, and
    duplicate-event cases.
-   Test OTP rate limits and replay/expiry behavior.
-   Test webhook signature failure and idempotency.

### Web

-   Component tests where useful.
-   Playwright flows for login, course access, schedule, join meeting,
    instructor controls, and admin management.
-   Verify responsive layouts and permission/error states.

### Flutter

-   Unit tests for state/controllers and models.
-   Widget tests for core screens and meeting controls.
-   Integration tests on Android and iOS devices/emulators.
-   Test microphone/camera permissions, background/foreground
    transitions, screen sharing, and reconnects on real devices.

### Performance

-   k6 or equivalent for API load tests.
-   Realistic meeting load tests using provider-supported tools and a
    documented test profile.
-   Test multiple concurrent meetings, not only a single room.
-   Track API latency, error rate, database load, connection failures,
    and media quality indicators.

### Required checks before marking a phase complete

-   Formatter passes.
-   Lint passes.
-   Type checking passes.
-   Relevant automated tests pass.
-   Build succeeds for affected applications.
-   Acceptance criteria are demonstrated.
-   Known limitations are documented.

## 16. Environment configuration

Create `.env.example` with names and safe placeholders only. Validate
environment variables at startup.

Expected categories: - Application environment and public URLs. -
PostgreSQL connection. - Redis connection, if used. -
Authentication/session secrets. - SMS provider credentials. - LiveKit
URL, API key, API secret (server only). - Push notification
configuration. - Object storage credentials, if enabled. - Logging and
monitoring configuration.

Never commit real `.env` files. Never expose server-only variables
through Next.js public environment variables or Flutter build
configuration.

## 17. Implementation phases

Claude Code must implement in this order unless the user explicitly
changes it.

### Phase 0 --- Discovery and decisions

-   Inspect repository and existing files.
-   Confirm client decisions listed in Section 18.
-   Produce architecture diagram, ADRs, and implementation plan.
-   Verify current provider documentation and SDK compatibility.

### Phase 1 --- Foundation

-   Monorepo/workspace setup.
-   Docker Compose for local PostgreSQL and optional Redis.
-   Express skeleton, configuration validation, logging, health
    endpoint.
-   Next.js and Flutter app skeletons.
-   CI formatting, linting, type checks, and basic tests.

### Phase 2 --- Database and identity

-   Prisma schema and migrations.
-   Phone OTP provider integration or approved custom implementation.
-   Account invitation/approval lifecycle.
-   Sessions, refresh/revocation, role and scope authorization.
-   Admin account management.
-   Security tests.

### Phase 3 --- Courses and scheduling

-   Courses, groups/batches, enrollments, instructor assignments.
-   Student and instructor dashboards.
-   Instant and scheduled meeting CRUD.
-   Meeting access checks and calendar/time-zone handling.

### Phase 4 --- Meeting proof of concept

-   Integrate LiveKit in web and Flutter.
-   Backend token issuance and authorization.
-   Audio/video, participant list, screen sharing, connection states.
-   Validate SDK/platform requirements on physical devices.
-   Do not proceed to advanced moderation until this baseline is stable.

### Phase 5 --- Meeting controls and attendance

-   Waiting room if approved.
-   Instructor moderation and meeting lock/end.
-   Attendance event ingestion, idempotency, reconciliation.
-   Chat, hand raise, reactions according to confirmed scope.

### Phase 6 --- Notifications and administration

-   Push notifications and reminders.
-   Device/session management according to confirmed policy.
-   Audit logs and attendance reports.
-   Admin settings and operational views.

### Phase 7 --- Hardening and release

-   Security review.
-   Accessibility and UX review.
-   Load/capacity testing against agreed profile.
-   Backup/restore test.
-   Store release preparation, privacy disclosures, and production
    runbooks.

## 18. Client decisions required --- do not assume

1.  **Account creation:** Admin-created/invited accounts only, or may
    students self-register and await approval?
2.  **Device restriction:** One mobile device, one active session across
    all platforms, or concurrent web + mobile allowed?
3.  **Meeting capacity profile:** 100--150 total attendees with how many
    cameras publishing simultaneously?
4.  **Provider:** LiveKit Cloud or self-hosted LiveKit? Confirm region,
    budget, data residency, and operational ownership.
5.  **Chat:** Meeting-wide only, or private messages too?
6.  **Waiting room:** Required for all meetings or configurable?
7.  **Recording:** Excluded from first release unless explicitly
    approved?
8.  **Notifications:** SMS, push, email, or combination? Email is not
    used for registration, but may still be used for optional notices if
    approved.
9.  **Attendance policy:** What counts as attendance, and how should
    reconnects or late joins be treated?
10. **Time zone:** Bangladesh time only, or users/courses in multiple
    time zones?
11. **Browser support:** Which desktop and mobile browsers must be
    supported?
12. **Data retention:** Retention periods for attendance, audit logs,
    account data, and any future recordings?
13. **Branding:** Client logo, colors, typography, and design
    references.
14. **Hosting and ownership:** Who owns cloud accounts, provider
    billing, production access, and incident response?

## 19. Definition of done

A feature is complete only when: - Its behavior matches an approved
requirement. - Authorization is enforced server-side. - Error, loading,
and empty states are handled. - Automated tests cover important paths
and security boundaries. - It works on the relevant web/mobile
platforms. - API and architecture documentation are updated. - No
secrets or sensitive data are exposed. - The implementation has been
tested, not merely generated.

## 20. Official documentation references

Use current official documentation during implementation; do not rely on
remembered SDK APIs.

-   LiveKit Flutter SDK:
    https://docs.livekit.io/transport/sdk-platforms/flutter/
-   LiveKit connection and room concepts:
    https://docs.livekit.io/intro/basics/connect/
-   LiveKit overview and deployment options:
    https://docs.livekit.io/intro/about/
-   Next.js: https://nextjs.org/docs
-   Flutter: https://docs.flutter.dev/
-   Express: https://expressjs.com/
-   Prisma: https://www.prisma.io/docs
-   PostgreSQL: https://www.postgresql.org/docs/
-   Firebase Cloud Messaging:
    https://firebase.google.com/docs/cloud-messaging

------------------------------------------------------------------------

**End of specification.**
