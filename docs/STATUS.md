# Delivery status

Phases are defined in [plan.md](../plan.md) §5.

## Phase 0: Decisions and setup

Done: docs reviewed and conflicts resolved; decisions D1–D10 recorded; ADR-005 to ADR-009
written in [docs/decisions](decisions/).

Still open (none block current work):

- **A2 join codes:** still unconfirmed. Phase 6 uses the defaults proposed in
  [ADR-007](decisions/ADR-007-join-code-policy.md) (see Phase 6 below); confirm or change them.
- **Outside accounts:** Neon, OVHcloud, Cloudflare, Firebase, an SMS provider, Apple
  Developer and Google Play, from Phase 7–8; LiveKit from Phase 9.

## Phase 1: Foundation (code complete; device checks outstanding)

### Backend (`apps/api`)

- Express 5 API with Zod-validated config, Pino logging with redaction, request IDs,
  helmet, a CORS allowlist, and one error envelope `{ error: { code, message, details, requestId } }`.
- `GET /health` (never touches the database, so Neon's free tier can sleep) and `GET /ready`
  (database + Redis, details logged but not returned).
- OpenAPI 3.1 generated from Zod schemas; Swagger UI in dev; CI fails on drift.
- BullMQ worker process with a heartbeat job and graceful shutdown.
- Prisma 7 with the `pg` driver adapter wired up; no models yet (Phase 2).
- Tests: 26 unit and 3 integration (real PostgreSQL and Redis).

### Mobile (`apps/mobile`)

- Build environments `dev`, `staging` and `prod` via `--dart-define-from-file`.
- Dio client with failures mapped to plain-English messages; secure storage; connectivity.
- UK time helper (Europe/London, GMT/BST) with tests, including a Bangladesh-local instant.
- Design system from Design.md with **light and dark themes**: tokens, theme and components
  (buttons, card, grouped list and switch rows, text field, status pill, bottom nav, profile
  header, confirm dialog, focus ring, and empty, error and loading states).
- Theme switching (plan.md §2.6): Light / Dark / Use device setting (default), saved on the
  device and applied before the first frame; `AppThemeToggle` (sun ↔ moon) and the Appearance
  settings group; circular reveal from the bottom-left to the top-right corner, with a
  cross-fade under reduce motion.
- Client logo used as the app icon (Android adaptive and iOS), the native splash (light and
  dark, Android 12+ and earlier, iOS) and the start screen (replaced in Phase 3 by the splash
  and sign-in screens).
- Start screen with a live API connection check (removed in Phase 3); dev-only component gallery
  with the theme toggle, the Appearance group and colour swatches for palette review.
- Tests: 42, including the reveal, the saved preference, reduce motion, screen-reader tap
  actions, keyboard focus rings, touch-target and text-contrast checks in both themes, and
  layout at 200% text size in both themes.

### Still to do before Phase 1 exits (plan.md Phase 1 exit)

- ~~Run the app on an Android emulator~~ (done 2026-12-11, see "Emulator run and design pass" below).
  An iOS simulator run still needs a Mac.
- Profile the circular reveal on a mid-range Android phone (`flutter run --profile`) and
  confirm no dropped frames. The emulator uses a software GPU, so its frame times mean nothing.
- Push to GitHub and get CI green.

### Tooling

- pnpm workspace, Prettier, ESLint (strict type-checked), Docker Compose (PostgreSQL 17,
  Redis 8), GitHub Actions CI for the API and the app.

## Phase 2: Database schema and core security (complete)

Backend only; the mobile app is unchanged.

### Database (`apps/api/prisma`)

- All 25 tables from plan.md, as one migration (`20261208094627_init_schema`), with UUIDv7 ids
  and UTC timestamps.
- Partial unique indexes: one active session per user, one active enrollment per student and
  group, one active assignment per instructor and group, one granted access and one active ban
  per student and meeting. Unique `phone_e164` and `provider_event_id`.
- CHECK constraints, including `ends_at > starts_at`, E.164 phone format, counters that can't go
  negative, and status/timestamp pairs that must agree (for example, a revoked session must have
  a reason).
- `audit_logs` and `security_events` are append-only: a trigger rejects UPDATE and DELETE.
  The retention job will need `SET LOCAL musa.retention_purge = 'on'` to delete old rows.
- The three roles are inserted by the migration, so production needs no seed.

### Security and shared code (`apps/api/src`)

- **Errors:** one catalogue of 25 codes with their HTTP status, published in the OpenAPI
  contract as the `ErrorCode` enum. `AccountNotActiveError` gives a plain message for pending,
  rejected, suspended and deactivated accounts.
- **authenticate:** Bearer JWT (HS256, 15 minutes) → session row (not revoked, not expired) →
  user and roles → `req.auth`. A token whose user doesn't match its session is recorded as a
  critical security event.
- **authorize:** `requireActive`, `requireRole`, `assertAllowed` (404 where hiding a resource's
  existence matters, otherwise 403), and policies for groups, courses, meetings and users.
  Deny by default; ADMIN passes instructor checks (D5).
- **Rate limiter:** one atomic Redis Lua script, keys hashed with HMAC, per-category rules in
  `src/config/rate-limits.ts`, `429` + `Retry-After`. Fails closed for OTP request, OTP verify,
  session refresh and meeting join; fails open for the rest.
- **Building blocks:** `withTransaction` (after-commit hooks, retry on serialisation failure),
  `findPage` (applies the authorisation filter to both count and page), audit log writer
  (redacts secrets in before/after), outbox writer (row in the transaction, BullMQ job after
  commit), security-event writer (IP stored only as a hash).
- **Logging:** database errors no longer leak row data (such as phone numbers) into logs.
- **Phone numbers:** normalised to E.164, UK by default.

### Seed and admin CLI

- `pnpm db:seed`: 13 users (admin, 2 instructors, 6 students, and pending, suspended and
  rejected accounts), 3 courses, 3 groups, enrollments and assignments, including removed ones.
  Uses Ofcom's drama numbers (07700 900xxx). It refuses to run in production or against a
  non-local database, and re-running it changes nothing.
- `pnpm admin:create --phone <number> --name "<name>" [--promote]`: creates the first admin
  (A1), or promotes an existing active account with `--promote`. Writes an audit row and masks
  the phone number in its output.

### Tests

- 99 unit tests (policies, error envelope, rate limiter, authenticate, authorize, shared
  helpers) and 51 integration tests against real PostgreSQL and Redis.
- The integration run drops the test schema and applies every migration from empty each
  time, so "migrations apply cleanly from empty" is checked on every run.

## Phase 3: Authentication end-to-end (complete)

### Backend (`apps/api`)

- **Sign-in codes:** `POST /auth/otp/request` normalises the number (UK by default), applies
  per-phone and per-IP limits and a 60-second resend wait, and texts a 6-digit code from a secure
  random source. The code is stored only as an HMAC with its purpose and a 5-minute expiry. A new
  code cancels the old one, and the reply never says whether the number has an account.
- **Checking codes:** `POST /auth/otp/verify` allows 5 attempts, counted atomically before the
  check. A code can be used once. After 5 wrong attempts the code is cancelled and a security
  event is recorded.
- **Outcome of a correct code:**
  - New number: a student account waiting for approval, with an audit row and a
    `registration.submitted` outbox event.
  - Waiting for approval: a limited (status-only) session.
  - Active: a full session, or `409 ACTIVE_SESSION_EXISTS` if another device is signed in (D4).
  - Rejected, suspended or deactivated: a stable error code with the school's reason, and no
    session.
- **Sessions (ADR-006):**
  - `POST /auth/session/refresh` rotates the refresh token. Reusing an old one ends the session
    and records a security event.
  - The 30-day limit counts from sign-in; refreshing doesn't extend it.
  - Also added: `POST /auth/logout`, `GET /auth/me`, `GET /auth/registration-status`,
    `PATCH /auth/registration` (name) and `GET/PATCH /users/me`.
  - The device's model, OS and app version are recorded with each sign-in.
  - Rejecting, suspending or deactivating an account ends its session at once. A `401` says why
    (`details.reason`).
- **SMS:** `SMS_PROVIDER=dev_mailbox` (the default outside production) keeps texts in memory and
  serves them at `GET /api/v1/dev/sms`, so sign-in can be tested without a provider. Production
  refuses `dev_mailbox` at startup and defaults to `none`.
- **Logs:** phone numbers are masked; codes and tokens never appear (checked in the demo log).
- The OpenAPI contract is regenerated with every new path and error code.

### Mobile (`apps/mobile`)

- **Launch:** the splash restores the session from secure storage, then calls `/auth/me`. If the
  server can't be reached, it shows "Couldn't connect" with a retry and doesn't sign anyone out.
- **Sign-in:** phone entry with a country picker (UK +44 by default, plus 22 common countries)
  and the last number filled in. The code screen offers one-time-code autofill, submits on the
  sixth digit, says how many attempts are left, handles an expired or used-up code, shows a resend
  countdown and has "Change number". Dev builds can fill the code from the dev mailbox.
- **States:**
  - New account: a name step, then "Waiting for approval" with "Check status". Once approved, the
    person signs in again.
  - Blocked screen for rejected, suspended (with the school's reason), deactivated, and "Already
    signed in elsewhere: contact the school to sign out your other device" (D4).
  - The sign-in screen says why someone was signed out (expired, the school signed you out,
    security, approved).
- **Session handling:** the auth interceptor adds the token and runs one refresh at a time for
  all waiting requests. Any other `401`, or a refused refresh, clears the tokens and returns to
  sign-in with the reason. Being offline never signs anyone out. Signing out needs the server: an
  ended session left open there would block the next sign-in (D4).
- **Routing:** one pure redirect function (auth state + status + role) decides every route. Each
  role has its own bottom-nav shell: Student and Instructor (Home, Classes, Profile), Admin (Home,
  People, Profile). Another role's screens can't be opened by URL. The Home, Classes and People
  tabs are placeholders for later phases.
- **My Profile (S8/A4)** with name editing, and **Settings (S9)** with Appearance, Help, app
  version and a confirmed sign-out. The theme is still applied before the first frame.
- The Phase 1 start screen and its API check are removed; the splash replaces them.

### Tests and acceptance

- API: 107 unit and 95 integration tests. Phase 3 covers:
  - wrong, expired, reused and brute-forced codes
  - per-phone and per-IP limits, and the resend wait
  - pending users kept out of the platform, and suspended sign-in
  - concurrent sign-ins
  - refresh rotation, reuse and expiry, and logout blocking reuse
  - UK and Bangladesh numbers, and the curly apostrophe in names
- Mobile: 108 tests. They cover the auth controller, the interceptor (one shared refresh,
  refusal, offline, revoked), every redirect rule, phone and name helpers, and the full app over
  a fake API (phone, code, registration, pending, blocked, profile, settings, sign out).
- Checks passing: format, lint, typecheck, `flutter analyze`, `dart format`, the API build, the
  debug APK build, and no OpenAPI drift.
- Demo against the real API and the dev database (scratch script, `curl`-style requests):
  - A new number registered and was left waiting, with `/users/me` returning
    `403 ACCOUNT_PENDING_APPROVAL`.
  - The seeded admin (`07700 900001`) got a full session with the ADMIN role.
  - A second device got `409 ACTIVE_SESSION_EXISTS`; after the first device signed out, the
    second could sign in.
  - The suspended seed student got `403 ACCOUNT_SUSPENDED` with the reason.

## Phase 4: Admin accounts, sessions and audit (complete)

### Backend (`apps/api`)
- `src/modules/admin/`: schemas, views, `AdminUsersService` (registrations, users, status,
  roles), `AdminSessionsService`, `AdminReportsService` (dashboard and audit log), routes and
  OpenAPI. Mounted at `/api/v1/admin` behind `protect` + `requireRole('ADMIN')` + the `admin`
  rate limit.
- Endpoints: dashboard; registrations (list, approve, reject with a reason); users (list with
  search, filter and sort, detail, create, update, suspend, reactivate, deactivate, assign and
  remove roles); sessions (platform-wide, per user, revoke); audit logs (filter by actor,
  action or `group.*`, target and date range).
- `setAccountStatus` now locks the user row (`FOR NO KEY UPDATE`), enforces the allowed
  transitions (422 `INVALID_STATE_TRANSITION` with `details.from`/`to`), and stores the request
  id. Approving a rejected account is allowed, to correct a mistake.
- Safeguards: `SELF_ACTION_NOT_ALLOWED` (an admin suspending or deactivating themselves,
  removing their own admin role, or revoking their own current session) and `LAST_ADMIN` (the
  ADMIN role row is locked, so two admins removing each other at once can't leave nobody).
- Outbox events: `account.approved`, `account.rejected` and `account.suspended`. Audit rows
  for every change; phone numbers in `user.updated` rows are masked.
- Tests: `tests/integration/admin.test.ts` (28 tests). They cover: non-admins are denied every
  route, approving twice or concurrently has no duplicate side effects, suspension revokes the
  session, the onboarding loop works, D4 device revocation works, and the last-admin and
  self-action guards hold. Results: API 107 unit and 123 integration tests pass; lint,
  typecheck, build and format pass; the OpenAPI contract is regenerated.

### Mobile (`apps/mobile`)
- **A1 dashboard**: greeting, a registrations summary card, platform stats, the theme toggle,
  and a Manage list (courses and groups, instructors, registrations, people, devices, activity).
- **A14 Registrations** (waiting and rejected), **A2 People** (search by name or phone digits,
  role and status filters), **A3 Add a person**, **A15 Person** (approve, reject with a reason,
  suspend, reactivate, deactivate, roles, the signed-in device, links to sessions and activity),
  **Edit details**, **A8 Devices and sessions** (platform-wide or one person's, sign out a
  device) and **A6 Activity log** (readable entries, filters by kind).
- Shared pieces in `core/widgets/`: a paged list (one grouped container, loads more as you
  scroll, drops stale answers), a debounced search field, filter chips (48dp, selected state
  announced) and a reason dialog. `dataVersionProvider` reloads every list after a change.
- Destructive actions are confirmed and name the person. Admins can't suspend, deactivate or
  sign out themselves, or remove their own admin role (the API refuses as well).
- Tests: admin flows over a fake API (onboarding approval, rejection reason, search, status
  changes, roles, device sign-out, activity filters), the paged list, and redirects for every
  admin route. Mobile total 121 tests at the end of Phase 4.

## Phase 5: Courses, groups, enrolments and assignments (complete)

### Backend (`apps/api`)
- `src/modules/courses/`: schemas, views, `CoursesService`, routes and OpenAPI.
- Endpoints: `/courses` (list with search and status, detail with groups, create, update,
  archive, restore), `/groups` (list with course, student and instructor filters, detail with
  `viewer.canManage`/`canTeach`, create, update, archive, restore), `/groups/:id/enrollments`
  (list, enrol, remove with an optional reason), `/groups/:id/instructors` (assign, remove),
  `GET /users/me/groups` (students) and `GET /instructor/groups` (instructors).
- Scope: admins see everything; instructors see the active groups they teach, with the class
  list (no phone numbers); students see the active groups they are in, without the class list.
  A group someone can't see answers 404, not 403.
- Rules: archiving a course archives its active groups (restoring the course doesn't restore
  them); groups can't be added to or restored in an archived course; only students who are
  active or waiting for approval can be enrolled, and only active instructors assigned.
- Enrol and assign are idempotent (`changed: false`, 200) and safe under concurrency (row locks
  and partial unique indexes on the active rows). Removal keeps the row as history (`REMOVED`,
  reason, who and when). Audit rows for every change; outbox events `enrollment.added` and
  `instructor.assigned`.
- Tests: `tests/integration/courses.test.ts` (14 tests): access control per role, pending and
  suspended students, unassigned instructors, concurrent enrolment, removal ending access but
  keeping history, eligibility, archiving and restoring, edit diffs in the audit log, search.

### Mobile (`apps/mobile`)
- **A13 Course Management**: Courses (search, active/archived) → Course (groups, add a group,
  edit, archive or restore) → Group.
- **Group** (one screen for every role, driven by `viewer`): students see the course, the
  description and their instructors; instructors also see the class list; admins also enrol
  students and assign instructors through searchable pickers, remove either (a reason is
  optional for students), edit, and archive or restore. People who can't be enrolled or
  assigned are listed with the reason.
- **A12 Instructors**: every instructor → their record, where **A15** now lists the groups a
  student is in or an instructor teaches, with "Enrol in a group" / "Assign to a group".
- **Student Home** ("Your groups") and **Instructor Home** ("Groups you teach"). A group opens
  inside the Home tab (`/student/groups/:id`, `/instructor/groups/:id`), so the bottom bar stays.
- Tests: `test/features/courses_flow_test.dart` (8 tests): the exit criterion (add a course and
  a group, enrol, assign), removal with a reason, archiving, enrolling from a person record, the
  instructor and student views, the empty Home, and tap-target, label and contrast guidelines on
  the admin group screen. Redirect tests cover every new route.

### Checks
- API: 107 unit and 137 integration tests; lint, typecheck, build and format pass; the OpenAPI
  contract is regenerated.
- Mobile: 130 tests; `flutter analyze` and `dart format` clean.
- Design pass (Design.md §14 with the ui-ux-pro-max guidance): grouped white sections, outline
  icons, black primary buttons, confirmations that say what happens, 48dp remove buttons with
  names for screen readers, status as text plus pill, loading and error rows inside sections.
- Exit demo (8 December 2026), with the real app against the local API and the dev database. No
  phone or emulator was available, so the app ran as a web build at phone size (375×812) in a
  throwaway copy with a web target added; the repo stays Android and iOS only:
  - The seeded admin (Alex Morgan) added the course "Van Theory Test (Phase 5 demo)" and the
    group "Wednesday Evenings - Group V1". In the picker, Sophie Clarke was enrolled; rejected
    and suspended students were listed with the reason they can't be enrolled. Priya Shah was
    assigned. The database has the active enrolment and assignment, and audit rows
    `course.created`, `group.created`, `enrollment.added` and `instructor.assigned`.
  - Priya, signed in, saw the group under "Groups you teach" and its class list (Sophie, no
    phone number), with no edit, enrol or remove controls. The bottom bar stayed in place.
  - Sophie, signed in, saw the group under "Your groups" with Priya as instructor and no class
    list.
  - All three signed out afterwards. The demo course and group are still in the dev database.

## Phase 6: Classes, scheduling and join codes, without video (complete)

### Backend (`apps/api`)
- `src/modules/meetings/`: schemas, views, `MeetingsService`, routes, OpenAPI, `join-code.ts`
  and `meeting-lifecycle.ts`; `src/shared/time/zoned-time.ts` and
  `src/shared/settings/platform-settings.ts`.
- Endpoints under `/meetings`: list (`when=upcoming|past|all`, `from`/`to`, group, status,
  search), detail, create, update, `start`, `end`, `cancel` (optional reason), `join-codes`
  (make a new code), `join-codes/revoke` (admins only) and `join` (eligibility check).
- State machine: SCHEDULED → LIVE → ENDED and SCHEDULED → CANCELLED; every other change is a 422.
  A scheduled class can be started from 60 minutes before its start time. An instant class is
  created LIVE. A live class can change its length but not its start.
- Who may do what: instructors manage classes for the groups they teach (only as host); admins
  manage every class and can name any assigned instructor as host. Students see the classes of
  their active groups; a class in an archived group is hidden from everyone except admins.
- Time: the API stores and returns UTC. Forms send London clock time (`startsAtLocal`,
  `YYYY-MM-DDTHH:mm`); the API converts it, refuses a time that doesn't exist (the hour the
  clocks go forward) and takes the first of two (the hour they go back). Responses include
  `startsAtLocal`, `endsAtLocal` and `timeZone: Europe/London`.
- Join codes: 8 characters from an alphabet without look-alikes (`ABCD-EFGH`), made with the
  class and shown once. Only `HMAC(JOIN_CODE_HASH_SECRET, meetingId|code)` is stored, compared
  in constant time; codes never appear in logs, audit rows or later responses. A partial unique
  index allows one active code per class (migration
  `20261208150000_meeting_one_active_join_code`). An ended or cancelled class refuses every
  join, so its code stops working without being revoked.
- Join check order: class missing (404) → cancelled or ended → hosts (no code needed) → locked
  → code required or wrong → not in the group (or explicitly allowed) → banned → too early
  (opens 15 minutes before) → full. Refusals are `200` with `eligible: false`, a reason code and
  a message. Wrong codes count against `join_code_failure` (5 per person per class and 100 per
  class in 15 minutes); going over records a `JOIN_CODE_REPEATED_FAILURES` security event.
- Safety job: when a class goes live, a BullMQ delayed job ends it at `endsAt` plus
  `MEETING_AUTO_END_GRACE_MINUTES` (default 30). The worker also sweeps hourly
  (`meetings-end-overdue`) for any it missed. Both write an audit row from the system actor
  `meeting-safety-job`. No database polling.
- Audit rows for every change; outbox events `meeting.created`, `meeting.updated` and
  `meeting.cancelled`.
- New env: `JOIN_CODE_HASH_SECRET` (secret, required) and `MEETING_AUTO_END_GRACE_MINUTES`.
- Tests: `tests/unit/meetings-time-and-codes.test.ts` (London conversions across both clock
  changes, the gap and the overlap; code format and hashing; the transition matrix) and
  `tests/integration/meetings.test.ts` (17 tests): scheduling at the right UK time across the
  March change, scope per role, the transition matrix, early start, upcoming and past lists,
  auto-end, every refusal reason, a code for another class, rotate and revoke, suspended,
  pending and revoked sessions, the security event, and the code never reaching logs, responses
  or the database.

### Mobile (`apps/mobile`)
- **S2/I3/A11 Classes**: Upcoming, Past and Week. The week view is a Monday–Sunday strip with a
  dot on days that have classes; picking a day lists them. Hosts get "Schedule" and "Start
  now". Students and instructors reach it from the Classes tab; admins from Home → All classes
  (`/admin/classes`).
- **S1/I1 dashboards**: Student and Instructor Home show the next classes above the groups, and
  hosts get "Schedule a class" and "Start a class now". Admin Home lists the next classes too.
  Student and Instructor Home have the quick theme toggle in the top bar.
- **S3/I6/A10 Class**: course and group, title, status, description; date, time, length and
  host in UK time (GMT/BST shown); the cancellation reason. Students get "Enter join code".
  Hosts start, end (with a confirmation), edit and cancel (with an optional reason), see whether
  a code is active, and make a new code. Admins can also revoke it. "Enter class" stays hidden
  while `videoEnabled` is off.
- **I4/I5 form**: group picker, title, description, UK date and 24-hour time pickers, length
  chips and student mic/camera/screen-share switches. Editing sends only what changed. API field
  errors appear beside their fields.
- **Join code sheet**: shown once after creating or making a new code, large and spaced, with
  Share (the system share sheet via `share_plus`), Copy and Done.
- **S4 Join**: the code field upper-cases and inserts the dash as you type. A wrong code shows
  under the field; other results show in a card: accepted, not open yet (with the opening
  time), or refused with the reason in plain English.
- Tests: `test/features/meetings_flow_test.dart` (9 tests): scheduling a class and sharing its
  code (exit criterion), starting a class now, the student view in BST, join code entry with
  each kind of refusal, admin rotate and revoke, instructor cancel with a reason (and no
  revoke), the week view, and tap-target, label and contrast guidelines on the list, week and
  class screens. Redirect tests cover every new route. `pumpMusaApp` now uses an empty fake
  meetings API by default.

### Checks
- API: 133 unit and 154 integration tests; lint, typecheck and build pass; the OpenAPI contract
  is regenerated. `prettier --check` flags only the known file outside the project (see Known
  limitations).
- Mobile: 140 tests; `flutter analyze` and `dart format` clean; the debug APK builds.
- Design pass (Design.md §14, ui-ux-pro-max and better-ui): grouped white sections, outline
  icons, black primary buttons, status as text plus icon, times always labelled as UK time,
  48dp targets. Fixed in the pass: the week strip's day cells now expose their tap to screen
  readers and use the same press style as the filter chips (no ripple, light overlay, focus
  ring); the join result fades in (opacity only, so it suits reduced motion).
- Not yet done: an exit demo on a phone or emulator against the local API.

## Phase 7: Notifications, announcements and platform settings (code complete; device demo outstanding)

### Backend and worker (`apps/api`)
- **Outbox dispatch**: after a transaction commits, its outbox events are queued at once (the
  fast path). A sweep every 15 minutes re-queues anything still `PENDING`. The dispatcher locks
  the row (`SELECT … FOR UPDATE`) and marks it `DISPATCHED` in the same transaction as the
  notifications it creates, so a re-run does nothing. After the last attempt the row is
  `FAILED`. Every notification has a unique `dedupe_key`, so a repeat never creates a second one.
- **Events handled**: registration submitted (to admins), account approved, rejected and
  suspended, class created, started, rescheduled and cancelled (not to the person who made the
  change, and skipped once the class is over), announcements, and platform settings changes
  (reminders are re-planned).
- **Reminders**: one BullMQ delayed job per class and reminder offset (`reminder-<meeting>-<offset>`).
  Rescheduling moves the jobs and cancelling removes them. When a job fires it checks again: the
  class must still be scheduled at the same start time, the offset still in settings, and the
  class not yet started. The dedupe key includes the start time
  (`meeting.reminder:<meeting>:<user>:<offset>:<startMs>`), so a reminder can't be sent twice
  for the same start. The sweep also re-creates any missing jobs for the coming days.
- **Push (FCM HTTP v1)**: one delivery row per active device token. A muted category or no
  device gives one `SKIPPED` row (`MUTED` / `NO_DEVICE`). The OAuth token comes from a
  service-account JWT signed with `jose`; there's no Firebase Admin SDK. `UNREGISTERED` and
  `INVALID_ARGUMENT` answers mark the token invalid. 429, 5xx and 401 answers are retried with
  backoff. Pushes carry only a title, body, type and IDs: never phone numbers or join codes.
  Android pushes use the `classes` channel; a collapse key per class stops duplicate banners.
- **Push tokens**: `POST /notifications/push-tokens` and `…/unregister`. People waiting for
  approval can register too, so the "approved" push reaches them. A token moves to whoever
  registers it last. Signing out, an admin ending the session, and refresh-token reuse
  invalidate that device's tokens. A status-change sign-out keeps them, so the account notice
  still arrives.
- **In-app notifications**: `GET /notifications` (with `meta.unread`), `/unread-count`,
  `POST /:id/read`, `/read-all`, and `GET`/`PATCH /preferences` (class reminders, class changes,
  announcements). The switches mute the push only. Account messages always push.
- **Admin**: `GET /admin/notifications/summary` (last 7 days and active devices),
  `GET`/`POST /admin/announcements` and `GET /admin/announcements/:id`, with per-person
  delivery stats (read, pushed, waiting, failed, no push). Audiences are everyone, all students,
  all instructors, or one group (archived groups are refused). Each send writes an
  `ANNOUNCEMENT_SENT` audit row.
- **Platform settings**: `GET`/`PATCH /admin/settings` for the attendance threshold (1–100 or
  not set), reminder offsets (up to 3, 5 minutes to 7 days), the default class capacity
  (1–1000) and `videoEnabled` (refused with 422 until Phase 10). Updates take an advisory lock,
  write one audit row per changed key and emit an outbox event.
- **Cleanup job** (daily): sign-in codes older than 1 day, sessions ended or expired 90 days
  ago, dispatched outbox rows after 30 days, and invalid push tokens after 30 days, deleted in
  batches.
- **Worker**: `system` (concurrency 1), `outbox` (4) and `notifications` (8) queues.
  Schedulers: heartbeat every 5 minutes, overdue classes hourly, outbox sweep every 15 minutes,
  cleanup daily.
- **Schema** (migration `20261208170000_phase7_notifications`): an `announcements` table, push
  preference columns on `users`, and `dedupe_key` and `announcement_id` on `notifications`.
- **New env**: `PUSH_PROVIDER` (`fcm`, `log` or `none`) and `FCM_SERVICE_ACCOUNT_JSON` (raw or
  base64 JSON; secret). The default is `log` in development; in production it is `fcm` when a
  key is set, otherwise `none`. `log` is refused in production, and `fcm` without a key is
  refused everywhere.
- **Tests**: `tests/integration/notifications.test.ts` (22 tests) covers:
  - The exit criterion: a reminder before class and a push on cancellation, with no duplicate
    reminders.
  - Reschedule, instant classes, and idempotent and concurrent dispatch.
  - The sweep, FAILED marking, dead tokens and retries.
  - Preferences, sign-out, a token moving to another person, the approval and suspension
    pushes, and list/read.
  - Announcements, settings and cleanup.

  `tests/unit/notifications.test.ts` (12 tests) covers the FCM client, env rules, wording in GMT
  and BST, and reminder planning.

### Mobile (`apps/mobile`)
- **Push layer** (`lib/core/push`): `PushMessaging` with a Firebase implementation and a
  disabled one. Firebase is configured with `--dart-define` keys in `config/<env>.json`; with
  any key empty the app runs without push (see the mobile README).
- **Push coordinator**:
  - Once someone is signed in (or waiting for approval), it asks for permission once and
    registers the token, and again whenever Firebase rotates it.
  - A push that arrives while the app is open bumps the unread badge and shows a banner with
    "View".
  - Tapping a push (in the background, or one that launched the app) opens the class, or the
    notification list. A launch push waits until sign-in finishes.
- **S6/I11 Notifications**:
  - Reached from a bell with an unread badge on every Home top bar. It sits on top of the
    Home tab (`/<role>/notifications`), so classes opened from it keep the bottom bar and
    Back returns to the list.
  - Has All and Unread filters and "Mark all read".
  - Unread rows are bold, show a dot and are announced as "Unread". Opening one marks it read
    and opens its class.
  - Times read "5 min ago", "Today, 18:00" and so on, in UK time.
- **Settings → Notifications**:
  - Shows whether this phone allows notifications ("Allow notifications" if not asked yet, or
    how to turn them back on).
  - Three switches for class reminders, class changes and announcements. They save at once
    and roll back on error.
- **A7 Announcements** (Admin Home → Manage):
  - A summary card for the last 7 days and the push status (on, test mode, not set up).
  - The list shows each announcement's read count.
  - The new-announcement form has audience chips and a group picker for "One group", a
    lock-screen privacy note, and a confirmation that names who will get it.
  - The detail shows delivery stats and pulls to refresh while it sends.
- **A5 Platform settings** (Admin Home → Manage):
  - Reminder choices (15 minutes to 2 days, up to 3).
  - Default class size, and an attendance target switch with a percentage.
  - Video shown off and explained.
  - Sends only what changed, and shows who changed each setting and when.
- **Android**:
  - `POST_NOTIFICATIONS` permission.
  - The high-importance `classes` channel, created in `MainActivity.kt`.
  - A white bell silhouette as the status-bar icon (`res/drawable/ic_notification.xml`).
- **iOS**: `UIBackgroundModes` → `remote-notification`.
- **Tests**: `test/features/notifications_flow_test.dart` (15 tests) covers:
  - The badge, opening a reminder, and mark all read.
  - The permission prompt and token registration (and re-registration).
  - What happens when permission is denied.
  - The foreground banner, a tapped push, and a launch push.
  - Preference switches.
  - Sending an announcement and its stats, and the group requirement.
  - Platform settings with validation.
  - Time and route labels.

  Redirect tests cover the new routes. `pumpMusaApp` uses an empty fake notifications API by
  default.

### Checks
- **API**: 145 unit and 176 integration tests pass. Lint, typecheck and build pass, and the
  OpenAPI contract is regenerated.
  - After the integration run, the Android payload's `click_action` was removed: with no
    matching intent filter it can stop taps from opening the app. Unit tests, lint, typecheck
    and Prettier pass after that change.
- **Mobile**: 155 tests pass, `flutter analyze` and `dart format` are clean, and the debug APK
  builds.
- **Design pass** (Design.md §14 with ui-ux-pro-max): grouped white sections, outline icons,
  48dp targets (the bell included), and unread shown by weight, a dot and a spoken label rather
  than colour alone. The badge is announced as "Notifications, 2 unread", not a bare number.
  Notification icons pair a tone with a distinct glyph.
- **Found and fixed while testing**:
  - Opening a class from a top-level notification page stacked the shell page twice (a
    duplicate page key in go_router). The list now lives inside each Home tab.
  - Push deep links use `go`, so they work from any screen.
- **Not yet done**: a device demo of a real push (this needs a Firebase project; see Known
  limitations).

## Phase 8: Infrastructure, beta readiness and UK GDPR (code complete; accounts and devices outstanding)

Everything that can be built and tested without the outside accounts is done and was run
locally in Docker. Setting up the accounts, servers and store listings is a step-by-step job in
[DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md); every setting is in
[ENVIRONMENT.md](ENVIRONMENT.md).

### Infrastructure (`infra/deployment`, `apps/api/Dockerfile`, `.github/workflows/deploy.yml`)
- **Docker image** (`apps/api/Dockerfile`): one multi-stage build. The `runtime` target runs the
  API or the worker as the non-root `node` user under tini, with `pg_dump` 17 for backups and a
  health check on `/health`. The `migrate` target runs `prisma migrate deploy` as a release step.
  The git SHA becomes `SENTRY_RELEASE`.
- **Server** (`infra/deployment/docker-compose.yml`): api, worker, Redis 8 (AOF, `noeviction`,
  never published) and Caddy 2 (HTTPS from Let's Encrypt, HSTS, `/privacy` served as a static
  page). App containers are read-only with `/tmp` in memory, drop all capabilities, use
  `no-new-privileges`, restart unless stopped, and rotate logs. The worker's health check
  watches a file its 5-minute heartbeat refreshes. Caddy's access log drops query strings,
  `Authorization` and cookies.
- **Server setup** (`bootstrap-vm.sh`): Ubuntu 24.04 (OVHcloud since 2026-12-16):
  updates and automatic security updates, Docker, a `deploy` user with key-only SSH, no root or
  password login, fail2ban, and a host firewall open only on 22, 80 and 443.
- **Deploys** (`deploy.yml`, `deploy.sh`): after CI passes on `main`, the images are built
  once, tagged with the commit SHA and pushed to GHCR, then deployed to staging. Production is a
  manual run of the same workflow (with required reviewers) that deploys an existing image.
  `deploy.sh` pulls, migrates (and stops, leaving the running version, if that fails), starts
  the new version, waits for `/health` and rolls back if it doesn't come up.
- **Database**: Neon in London (pooled `DATABASE_URL`, direct `DIRECT_URL` for migrations and
  backups), with migrations as the release step.
- **Storage**: S3-compatible (Cloudflare R2 in the EU; SeaweedFS locally, started by
  `pnpm db:up`). Private buckets for files and for backups. Uploads use presigned PUTs that fix
  the content type and length (checked against a real S3 server: a wrong type or size gets 403).
- **Backups**: the worker streams `pg_dump --format=custom` to the backups bucket at 02:15 UTC
  (`postgres/<env>/YYYY/MM/…`) and deletes dumps older than `BACKUP_RETENTION_DAYS` (30) only
  after a successful one. `pnpm backup run | list | restore` (or `node dist/cli/backup.js` on
  the server) restores into `RESTORE_DATABASE_URL` and prints the migration and row counts; it
  refuses to restore over the live database without `--overwrite-live --confirm <db>`.
  **Restore tested** locally: backup → bucket → restore into an empty database → same data.
- **Monitoring**: Sentry for the API and worker (errors only; events scrubbed of phone numbers,
  codes, tokens, cookies, request bodies and user details; jobs that fail for good are
  reported). A weekly worker check reads Neon compute usage and warns at 70% of the allowance.
  Uptime monitoring of `/health` is an outside service (runbook §9).
- **SMS**: Twilio for real texts (`SMS_PROVIDER=twilio`), through a Messaging Service (a UK
  sender ID, and a number where sender IDs aren't allowed) or a single sender. Numbers are
  masked in the logs, and only Twilio's error code and status are logged.

### Backend (`apps/api`)
- **Profile photo (A13)**: `POST /users/me/photo/upload-url` (JPEG, PNG or WebP, up to 2 MB;
  rate-limited as `file_upload`), then `PUT /users/me/photo` to confirm (the file is claimed
  only once), and `DELETE /users/me/photo`.
  An applicant waiting for approval may use these three too (any session scope), so the app's
  sign-up asks for an optional photo after the name (2026-12-22); the school sees it on the
  registrations screen. Rejected applicants lose it with the rest when they are erased.
  The confirm step reads the stored object back and refuses it if its size or real file type
  differs from what was announced. `GET /users/me` returns a signed `photoUrl` valid for an
  hour. Old photos are deleted from storage.
- **Export** (`GET /admin/users/:id/export`): everything held about one person as JSON
  (profile, roles, photo details, enrolments, instructor groups, classes hosted, sessions,
  devices, notifications and more). No tokens, code hashes or hashed IPs. Audited as
  `user.data_exported`.
- **Erasure** (`POST /admin/users/:id/erase`): only for deactivated or rejected accounts
  (otherwise 422 `ERASE_NOT_ALLOWED`). Removes the name, phone number, status reason, devices,
  sessions, push tokens, notifications and photo; the row stays with `erased_at` and a `+999…`
  placeholder number so classes and the audit log still point at an anonymous account. Audited
  as `account.erased` without personal data. Migration `20261209100000_phase8_erasure`.
- **Retention** (platform settings, admin-editable): notifications 365 days (30–1825),
  sessions 90 (30–730), security events 365 (90–1825), rejected applicants 180 (30–730). The
  daily cleanup applies them: it deletes old notifications, sessions and security events (the
  append-only trigger allows this only for the cleanup), erases rejected applicants after the
  period, and deletes abandoned or removed uploads from storage.
- **New env**: `DEPLOY_ENV`, `TWILIO_*`, `STORAGE_PROVIDER`, `S3_*`, `BACKUP_*`, `SENTRY_*`,
  `NEON_*`, plus `RESTORE_DATABASE_URL` for the restore CLI. All in ENVIRONMENT.md.

### Mobile (`apps/mobile`)
- **Profile photo**: tap the photo or the Photo row → take a photo, choose one, or remove it
  (with a confirmation). The image is shrunk to 1024 px, its GPS block is emptied before upload,
  and the type and size are checked on the phone. The header shows a spinner while uploading
  and keeps the initials if the image fails to load. iOS camera and photo-library texts added.
- **Privacy notice**: a readable screen at `/privacy`, linked from the phone (sign-in) screen
  and Settings → About, open before signing in. The same text is served at
  `https://<api-domain>/privacy` for the store listings.
- **Admin**: user details have a "Personal data" section with **Export data** (shares a
  `musa-data-<id>-<date>.json` file) and **Erase personal data** (confirmed). Erased accounts
  show "Personal data erased" in the list, and their details are read-only. Platform settings
  have a "Data retention" section.
- **Sentry**: on when `SENTRY_DSN` is set in `config/<env>.json`; no user, request details or
  screenshots, and numbers and codes masked in every message.
- **Release signing**: `android/key.properties` (git-ignored, example provided) signs release
  builds; without it they fall back to the debug key with a warning.
- **Config**: staging and prod `API_BASE_URL` are now obvious placeholders until the domains
  exist.

### Checks
- **API**: 161 unit tests pass (including Twilio, Sentry scrubbing, backup with a fake
  `pg_dump`, the Neon check and the new env rules), and the integration suite including
  `tests/integration/privacy.test.ts` (15 tests: photo upload rules, export, erasure, retention
  cleanup). Lint, typecheck and the OpenAPI contract are up to date.
- **Docker, run locally**: both images build; the migrate image migrates an empty database;
  the API and worker start as non-root with health checks passing; the worker schedules the
  backup; a backup goes to the bucket and restores; the restore guard refuses the live
  database; the server compose file and Caddyfile validate.
- **Mobile**: 170 tests pass (`test/features/privacy_flow_test.dart` adds 14: photo
  add/change/remove and errors, the privacy notice before and after sign-in, export and erase,
  retention settings, GPS stripping and Sentry scrubbing). `flutter analyze` and `dart format`
  are clean, and the debug APK builds.
- **Not done here** (needs accounts or devices): creating Neon, R2, Twilio, Firebase, Sentry,
  Oracle, GitHub environments and store listings; the first real deploy; real texts to UK and
  Bangladeshi numbers; TestFlight and Play internal testing; the beta checklist on four phones.

### What is left of Phase 8 (only you can do these)
The full to-do list with free and paid options and every key is in
[SETUP_GUIDE.md](SETUP_GUIDE.md) (2026-12-11; it also notes Oracle's halved free allowance and
Neon's per-project limits).

All of it needs an account, a server or a phone. Do them in this order; the step-by-step is in
[DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md).

1. Accounts and services: Neon (§1), Cloudflare R2 (§2), Twilio (§3), Firebase (§4), Sentry (§5).
2. The servers, DNS and GitHub environments (§6–§7), then push the repository to GitHub so CI and
   `deploy.yml` can run for the first time.
3. First staging deploy (§8), uptime monitor (§9), and the dated **restore test** on the real
   database (§10).
4. Fill in the privacy notice (legal name, address, contact, ICO number) and have it reviewed.
5. TestFlight and Play internal testing (§11; needs the Apple Developer and Google Play accounts).
6. Run [BETA_CHECKLIST.md](BETA_CHECKLIST.md) on 2 Android and 2 iPhones from the UK and
   Bangladesh (§12). Phase 8 exits when the client approves the non-video platform.


## Phase 9: LiveKit feasibility spike (built; device results and the budget decision outstanding)

Full write-up: [LIVEKIT_SPIKE.md](LIVEKIT_SPIKE.md). Proposed hosting decision:
[ADR-010](decisions/ADR-010-video-hosting.md).

**This phase is not finished.** Its exit needs a real Android phone and a real iPhone/iPad
sharing their screen to another device, and the client approving the video hosting. Neither has
happened (no phones, Mac or client decision here). Per plan.md §6, Phase 10 must not start until
both are done.

### Done and tested here
- **Local LiveKit server**: `pnpm db:up` also starts LiveKit 1.13.11 (`ws://localhost:7880`,
  config in `infra/docker/livekit/livekit.yaml`; ports 7880/7881 TCP, 7882 UDP). Set
  `LIVEKIT_NODE_IP` to the computer's LAN address for a real phone.
- **API**: `livekit-server-sdk` 2.20.2. A throwaway token route where the server chooses the room,
  identity and grants from the account's roles (hosts may share a screen; students camera and
  microphone only; a client-sent role, room or identity is ignored), and a signed webhook receiver
  (raw body, SDK signature check, 5-minute freshness, duplicate ids acknowledged once, bad
  signature → `401` + security event). Routes exist only with `LIVEKIT_SPIKE_ENABLED=true` and the
  API refuses to start with it on in production. New env: `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
  `LIVEKIT_API_SECRET`, `LIVEKIT_SPIKE_ENABLED` (ENVIRONMENT.md §1.4).
- **Verified against the real server**: signed `room_started`, `participant_joined/left` and
  `track_published/unpublished` webhooks from LiveKit were received and verified by the API (13
  events, none rejected).
- **Mobile**: `livekit_client` 2.15.0 (+ `flutter_webrtc`, `flutter_background`). A dev-only spike
  screen (gallery → video icon): connect, camera, microphone, screen share, adaptive stream +
  dynacast + simulcast, an instructor-focused layout (shared screen large, others in a strip) and a
  summary of the decoded resolution and frame rate. Android permissions and the media-projection
  foreground service are in the debug and profile manifests only.
- **Load test (LiveKit CLI, local Docker)**: 1 video publisher to 10 subscribers: no loss, about
  1.3 Mbps per viewer. 100 subscribers with 1 video + 5 audio publishers: every track delivered, no
  errors. **The loss seen with 50 and 100 subscribers (7–11%) comes from running the generator and
  server on one laptop and is not a capacity result** (details and caveats in LIVEKIT_SPIKE.md §4).
- **Budget model**: pricing read on 2026-12-10, cost table by class hours and bitrate. Bandwidth, not
  minutes, drives cost on the Ship plan.

### Not done (needs devices, a Mac or the client)
- Screen share on a real Android phone and a real iPhone/iPad; the per-device table in
  LIVEKIT_SPIKE.md §5.3 is blank.
- **iOS Broadcast Upload Extension**: the files are in `apps/mobile/ios/BroadcastExtension/` with a
  README, but not added to the Xcode project (needs Xcode on a Mac and the Apple Developer account).
  Nothing iOS-specific has been built.
- Decoded video with 10+ real participants on a phone; a load test from a second machine (Phase 12).
- Client approval of the video hosting and their classes-per-month figure (ADR-010 is Proposed).
- Effective Android `minSdk` to record in the spike write-up (§5.4).

### Checks
- API: 176 unit tests and 201 integration tests pass (25 new for LiveKit). The full
  integration run found one Phase 8 test that depended on today's date (the retention cleanup test moved
  a fixed-date test clock 2 days while the database stamps real time); it is fixed. Lint, typecheck and `prettier --check` pass.
- Mobile: 170 tests pass; `flutter analyze` is clean; the debug APK builds (minSdk 24); the merged debug manifest
  has the screen-share service and no battery-optimisation permission. The release merge could not run offline.
- Design pass: the spike screen is throwaway and dev-only; it uses the design system's components
  and tokens but did not get the design-skills review that real screens get (that is Phase 10's
  rebuilt room).

## Emulator run and design pass (2026-12-11, Phase 12 work done early)

### On the Android emulator against the local API
Pixel 6 emulator (software GPU), debug build with `config/dev.json`, API and worker running locally.
- **Worked:** native and in-app splash; sign-in with the dev mailbox code; the one-device (D4) block;
  the suspended screen with the school's reason; admin home and the theme switch with its reveal;
  approving a registration; a group's past students; "Start a class now", its join code sheet and the
  share text (UK times correct with the PC on another time zone); the student home with a live class;
  the join code field (upper case, dash added, "Code accepted"); sign-out keeping the number; the
  waiting screen's Appearance sheet. Notifications say "Not available" in the dev build, which has no
  Firebase, as expected.
- **Fixed from the run:**
  - Status-bar icons stayed white (from the splash) on light screens without an app bar. The app now
    sets them from the theme on every screen.
  - After a blocked sign-in (suspended, D4), "Back to sign in" lost the number. The number is now kept,
    since the right code proves it belongs to them.
  - On the join screen the keyboard covered the answer card. It now closes when the code is accepted.
- **Not done:** an instructor walk-through; reveal frame timing (needs a real phone); a real push
  (needs `FCM_SERVICE_ACCOUNT_JSON` in the local API's `.env` and a build with Firebase keys).

### Small fixes from the known limitations
- **Past students** (admins): a closed "Show N past students" row on the group screen lists who was
  removed, when, by whom and why, and opens the person.
- **Open phone settings**: when notifications are off, a row opens the app's notification page in the
  phone's Settings (Android built; iOS written, not built). Coming back to the app re-reads the
  permission and registers the phone if it was turned on.
- **Appearance while waiting**: the waiting screen has the theme switch and an Appearance sheet.

### Every-screen audit (`test/screens/screen_audit_test.dart`)
44 screens across the five roles (signed out, waiting, student, instructor, admin), each in light and
dark: 48 dp tap targets, a label on everything tappable, WCAG AA text contrast; and each at 200% text on
a 360 dp phone with no overflow. 132 checks, run in CI.
- **Found and fixed:** at 200% text the Notifications app bar's "Mark all read" text button pushed the
  title off screen (now a labelled icon button), and the announcements summary's heading and push pill
  overflowed (they now wrap).

### Golden images (`test/goldens/`)
A picture of every screen in light and dark at 393 × 852 dp (86 images, 2.6 MB, in
`test/goldens/screens/`), drawn with Roboto and the Lucide icons so they can be read. The week view
of the schedule is left out because it shows today's date. Font rendering differs between operating
systems, so they are tagged `golden` and CI runs `flutter test --exclude-tags golden`. Run them on the
development machine:

    flutter test --tags golden                   # compare
    flutter test --tags golden --update-goldens  # accept a deliberate change

The type scale now names the platform's system font (Roboto on Android, the San Francisco font on iOS)
instead of leaving it unset, so app bar titles and buttons use the same font as body text. Nothing is
bundled.

### Checks
- Mobile: 310 tests pass (CI set) plus 86 golden images; `flutter analyze` and `dart format` are clean.
- The design review of the goldens in both themes found nothing else to change.

## Launch splash (dark artwork)

The client supplied dark splash artwork (`assets/splashLogo.png`, a badge on black, with a mock-up
showing "LEARN • PRACTICE • PASS" and a thin progress bar). It replaces the earlier light splash.
- **Native launch screen** (`flutter_native_splash`, Android, Android 12+ and iOS): pure black in
  light and dark mode, with the artwork centred at 270 dp wide. Assets come from
  `tool/make_splash_assets.py`; `tool/make_brand_assets.py` no longer touches the splash files.
- **In-app `SplashScreen`** (`lib/features/auth/splash_screen.dart`): the same black, artwork, size and
  position (so there is no jump at the hand-off), the tagline below and a thin indeterminate bar near
  the bottom. The bar stands still with reduce motion, and screen readers hear "Signing you in".
  The "Couldn't connect" state is an ordinary themed screen.
- **Design.md deviation, on purpose:** the splash is black in both themes (Design.md's canvas is
  #F5F5F7). It is a brand moment and the artwork only works on black. Everything after it follows
  the normal theme.
- **Seen on the Android emulator** (2026-12-11): the native screen hands off to the in-app one without
  a jump. Still to check on a real phone: the status-bar icons on the black native screen with the
  phone in light mode (they follow the phone's theme until Flutter draws).

## Work while waiting for the server accounts (2026-12-15)

### One course: courses removed, groups kept
The school runs one course (driving theory), so the course layer is gone and groups stay as the way
admins and instructors organise students.
- **API:** the `courses` table, `CourseStatus` and `groups.course_id` are dropped (migration
  `20261215100000_single_course`; there was no production data). `modules/courses` is now
  `modules/groups`; `/courses` routes are gone; a class's `group` is `{ id, name }`. Seeds and
  tests updated; the OpenAPI contract is regenerated.
- **Mobile:** Admin home → **Groups** opens one list (search by name, Active/Archived, "Add a
  group" in the app bar) instead of Courses → Course → Groups. Golden images regenerated; the two
  course screens and their goldens are deleted.

### Archiving a group cancels its upcoming classes
- Archiving cancels every scheduled class of the group that hasn't ended yet (reason "The group
  was archived.", audited, reminders cleared through the outbox). Students get no cancellation
  push: the group is archived, so the dispatcher skips it.
- A **live** class blocks the archive (`422`, "“Road signs” is live now. End it before archiving
  the group.").
- Restoring the group doesn't bring the cancelled classes back; the app's confirm sheet and the
  archived group's footer say so. The success message says how many classes were cancelled.

### Notification icon
The Android status-bar icon (`res/drawable/ic_notification.xml`) is now the **steering wheel**
from the bottom of the Musa badge, as a white silhouette (rim, hub, three spokes), instead of a
plain bell. Checked at 24 px. The full badge stays the app icon.

### Attendance logic (Phase 11, without moderation; run against local LiveKit)
Follows ATTENDANCE_SYSTEM §4, §5 and §7 and the proposed A4 policy (actual live duration;
instructors and admins left out; "pending" until a minimum percentage is set).
- **Webhook receiver** (`modules/attendance/attendance-webhook.routes.ts`), `POST
  /api/v1/webhooks/livekit`: now mounted whenever LiveKit is configured, not only with the spike.
  Signature and 5-minute freshness checked on the raw body; a bad signature is `401` and a
  security event. Every verified event is stored once in `attendance_events` (keyed by LiveKit's
  event id) with what was done with it: PROCESSED, or IGNORED with a reason (UNKNOWN_ROOM,
  UNKNOWN_PARTICIPANT, NOT_TRACKED, ALREADY_RECORDED…). A database failure answers `500` so LiveKit
  retries.
- **Intervals** (`attendance-events.ts`): the room name leads to the class
  (`meetings.provider_room_name`, which will be `meeting-<class id>` from Phase 10) and the identity
  `user:<id>` to the account. One interval per LiveKit connection (new unique index on the participant
  SID). Events for one class are applied one at a time (an advisory lock). A leave that arrives
  before its join builds the interval from the join time LiveKit puts in every event; a repeated
  join changes nothing; a new connection ends the same person's older open one; a real leave time
  replaces an inferred one; the room finishing closes everyone; an admin's correction is never
  overwritten.
- **Calculation** (`attendance-calculator.ts`, pure): clip to start → end, merge overlaps,
  `P = A / D × 100`, Present ⇔ `A × 100 ≥ T × D` exactly (the stored percentage is rounded to 2
  places for display only). Pending while T isn't set or any interval needs review.
- **Summaries** (`attendance-summaries.ts`): every student enrolled while the class ran (so a
  no-show gets 0 % / absent, and someone removed later keeps their record) plus anyone else with
  only the student role who joined; never the host, instructors or admins. Stamped in the new
  `meetings.attendance_calculated_at`.
- **Clean-up job** (`attendance-reconciliation.ts`, worker queue `system`, every 2 minutes):
  finalises a class 2 minutes after it ends; for anyone still recorded as connected it asks
  LiveKit who is in the room. Still there after the end → closed at the end. Gone (lost "left"
  webhook, crashed app) → no time counted, marked for review, result "pending" until an admin
  corrects it, or until LiveKit's own late "left" event fills in the real time. LiveKit
  unreachable → waits, and after an hour finalises with those intervals marked for review. During
  a live class it flags drop-outs the same way.
- **Setting the minimum later:** when an admin sets the minimum percentage, classes whose results
  are "pending" only for that reason are worked out again within minutes. Results already decided
  keep the minimum they were judged against.
- **Spike:** the in-memory webhook inbox is gone; `GET /api/v1/dev/livekit/webhooks` (admin, spike
  only) now lists the last 200 receipts from PostgreSQL.
- **Against the local LiveKit:** the room-state call returns nothing for a missing or closed room,
  the participants for an open one, and an error when LiveKit is down. A participant joining a
  class room end to end needs Phase 10's join (rooms named after classes, the app's client).
- **Not built yet:** the attendance screens and the admin correction endpoint (`ATTENDANCE_CORRECTED`
  is reserved), moderation (lock, remove, ban, mute), and the Phase 10 join that sets
  `provider_room_name`.

### Checks
- API: 190 unit tests (13 new) and 220 integration tests (20 new in `attendance.test.ts`; the spike
  tests updated) pass. Lint, typecheck and `prettier --check` pass; no schema drift.
- Mobile: 315 tests pass (CI set); `flutter analyze` is clean; golden images regenerated (the
  Groups screens in both themes reviewed).

## Phase 10: Live meeting room (code complete; device matrix outstanding)

Built on the user's **LiveKit Cloud** project (`wss://musa-dev-8x06vg06.livekit.cloud`, keys in
`apps/api/.env`). The local Docker LiveKit still works for offline development.

### Backend (`apps/api`)
- **Join issues a room ticket.** `POST /meetings/:id/join` runs every Phase 6 check, then, when the
  class is live and video is on, adds `connection: { url, token, room, identity, expiresAt }`. The
  server picks everything: room `meeting-<class id>`, identity `user:<id>`, the display name, a
  10-minute token, and the grants. Hosts (the class's instructors and admins) may publish microphone,
  camera and screen share; students what the class allows (microphone on by default, camera and
  screen share off). **Nobody gets LiveKit room-admin rights**: moderation goes through the API
  (Phase 11). The token carries a `role` attribute (`host` / `student`) so the app can mark hosts.
- Students can join as soon as a host **starts** a class, even before the 15-minute window.
- **Room lifecycle:** starting a class (or an instant class) opens the LiveKit room after the
  transaction commits (capacity + 10 places for staff, empty timeout 10 min, departure timeout 20 s);
  ending it, by hand or by the auto-end job, closes the room, which disconnects everyone. Both are
  best effort: if LiveKit is briefly unreachable the room is created by the first join anyway, and
  the attendance clean-up job closes rooms left open after a class ended.
- `features.videoEnabled` in a class is true only when the setting is on **and** LiveKit is
  configured; the admin setting refuses to turn on (422) without LiveKit.
- **Checked against LiveKit Cloud** (2026-12-15): room opened with the right limits, host and
  student tokens verified (sources, no room admin, role attribute), room closed, a second close is
  harmless. That check found that Cloud answers a missing room with "requested room does not
  exist" (404 / `not_found`), which the close didn't recognise; fixed (`isRoomGone`, unit-tested).

### Mobile (`apps/mobile`)
- **Pre-join check** (`lib/features/meetings/room/`): camera preview, microphone and camera
  switches, "Turned off for students in this class" when the class doesn't allow one, and a blocked
  permission opens the app's own Settings page (new `openAppSettings` on the `musa/phone_settings`
  channel, Android and iOS) and is checked again on return. Hosts start with both on, students with
  both off.
- **Waiting for the host:** a student who enters before the class is live waits on the pre-join
  page; the phone reads the class every 15–20 s (jittered) and joins once it is live. It doesn't
  poll the join endpoint, whose rate limits are sized for joining (400 per network per 10 min).
- **Live room:** always Obsidian Glass. Focus layout (a shared screen first, then a host's camera,
  then whoever spoke last; your own screen share shows a notice, not a mirror) with a lazily built
  strip, or a grid of six per page. Only tiles on screen are built, so adaptive stream pauses video
  nobody sees; dynacast and simulcast as in the spike. A silver rim marks who is speaking; name
  chips show "Host" and a muted microphone. Controls: microphone, camera, screen share (hosts,
  Android), chat with an unread badge, people (read-only list), and More (switch camera,
  loudspeaker/earpiece, layout). Leave is a red pill at the top right; hosts choose "Leave, keep
  it live" or "End class for everyone".
- **Chat** is meeting-wide over LiveKit's data channel on LiveKit's own chat topic and format, so a
  future web client built on LiveKit's components can read it. Only people in the room see it;
  nothing is stored (max 500 characters, last 200 kept on the phone).
- **Connection states:** "Reconnecting…" while LiveKit restores a short drop; a weak-connection
  notice; if LiveKit gives up, the app asks the join endpoint for a new ticket (2 s, 5 s, 10 s) and
  then shows a clear failure with Try again. The class ending, being removed, or joining on another
  device each get their own end page. Leaving on purpose returns to the class page.
- **Phone states:** the screen stays awake in a class (`wakelock_plus`, new package); the camera
  turns off while the app is in the background and back on when it returns.
- **Entry points:** "Enter class" on the class page for hosts when the class is live and video is
  on; for students on the join screen once the code is accepted (the code travels as route data,
  never in the address). The room is `<classes>/<id>/room` under each role's own path, drawn over
  the tabs.
- **Android manifest:** camera, microphone, Bluetooth and the media-projection foreground service
  moved from the debug/profile manifests into the main one, so release builds can use them.
- The Phase 9 spike screen (`lib/features/dev/livekit_spike/`), its route and screenshot are
  deleted. The API's spike token route stays behind `LIVEKIT_SPIKE_ENABLED` for now.

### Checks
- API: typecheck, lint, 192 unit and 236 integration tests pass.
- Mobile: `flutter analyze` clean, 414 tests (new: room rules, join → pre-join → waiting → joins
  once started, host entry, redirect), 82 golden images (new: the pre-join check), screenshots
  regenerated.
- **Emulator run on LiveKit Cloud** (2026-12-15, Android emulator as the instructor): start a class
  now → Enter class → camera and microphone permission prompts → live camera preview → connected
  and published camera and microphone → the emulator's network dropped the media path, the
  "Reconnecting…" banner showed and the room recovered by itself → chat message sent → "End class
  for everyone" showed the end page, and LiveKit Cloud listed no open rooms afterwards.
  Fixed from that run: button labels were cut off ("Camera …", "Stop vid…") and unreadable over
  bright video, so labels are now short nouns (Mic, Camera, Share) with the off state shown by the
  slashed icon and white fill, over a shade in the preview; and sheets opened from tab pages (group
  picker, new join code, admin sheets, profile photo) now open above the floating tab bar instead
  of under it.
- Not yet done: the plan's device matrix (2+ Android, 2+ iOS, poor networks, Bangladesh → London)
  and the exit test (a tablet sharing slides to 10+ phones with chat). iOS screen share still needs
  the broadcast extension added in Xcode (a Mac), so the share button shows on Android only.

## Decisions to confirm

| Item | Notes |
| --- | --- |
| Dark palette | Proposed values in `apps/mobile/lib/core/theme/tokens/primitives.dart`, all checked for WCAG AA (text ≥ 6.3:1, input borders 5.2:1, status text ≥ 7.2:1). Review them in the gallery's Theme section; sign-off needed before Phase 3 (plan.md §9 Q8). |
| App name | **Decided 2026-12-16:** Musa Driving Theory Training Center, as on the logo. Under the phone icon it is "Musa Theory" (longer names are cut off); in the stores "Musa Driving Theory Training" (30 characters at most). |
| App IDs | Android `com.musadrivingtheory.musa_theory` and the matching iOS bundle ID are placeholders. Confirm before the first store upload (Phase 8). |
| Small logo | The badge's lettering is unreadable at launcher size and in notifications. The Android notification icon is now the badge's steering wheel as a white silhouette (2026-12-15). Confirm the client is happy with it. |
| Join codes (A2) | ADR-007 is unconfirmed. Phase 6 uses its proposed defaults: a code is made with each class; the class's instructors and admins can make a new code (the old one stops working); only admins can revoke; students never see a code in the app, only type it. Wrong-code limits are 5 per person per class and 100 per class in 15 minutes. |
| Token lifetimes | See ADR-006 (before release). |
| Rate-limit values | Tested with 150 people; listed in RATE_LIMITING §7. Still to decide: 30 sign-in codes an hour from one address is too few for a whole room's first sign-in on one Wi-Fi. |
| School contact details | Settings → Help says "speak to your instructor or the school office" because the docs give no phone number or email. The blocked screens also say "contact the school". Add the real details once the client provides them. |
| Country list | The phone screen lists the UK first, then 22 countries chosen as likely for students. Typing `+` and the full number works for any other country. Confirm the list with the client. |
| Lost sign-in reply | If the app never receives the answer to a correct code (connection drops at that moment), the server has a full session the phone doesn't know about, and D4 blocks the next sign-in until an admin ends it from Devices and sessions. This follows D4 strictly; the alternative is to let a new sign-in replace a session that has never been refreshed. |
| Approval needs a new sign-in | A waiting user's limited session isn't upgraded on approval. The app sees ACTIVE and asks the person to sign in again, which gives a full session through the normal one-device check. |

## Known limitations

| Item | Notes |
| --- | --- |
| Deploys not yet run | The repository is on GitHub; check its *Actions* page for CI results. The deploy workflow has never run on a server. The images, migrations and `deploy.sh` were rehearsed on the development PC (DEPLOYMENT_RUNBOOK §15). |
| Logo vs monochrome UI | The logo is used as an image only; its colours don't enter the UI palette. |
| Local PostgreSQL port | Docker PostgreSQL runs on **5433**, because a PostgreSQL install on this machine already uses 5432. |
| Accessible colours | Design.md's semantic colours fail 4.5:1 as text on their soft backgrounds, its border colour fails 3:1 on inputs, and its tertiary grey fails as hint text. Darker `*Text` variants, a stronger input border, and secondary-grey hints are used instead. |
| Native flavours | Separate dev/staging/prod app IDs and icons are still deferred: one app ID for all environments, so a phone holds either the staging or the production build. |
| Attendance rules | Built as A4 proposes (actual live duration, staff left out). The minimum is 10% of the class (client, 2026-12-16). Still to confirm with the client: whether short drop-outs get a grace period (none now: a reconnect's gap isn't counted). |
| SMS needs the Twilio account | Twilio is built in (Phase 8). Until `TWILIO_*` is set on a server, production runs with `SMS_PROVIDER=none`: sign-in codes return `503`. |
| Dev mailbox is in memory | Texts in `GET /api/v1/dev/sms` are lost on restart and are per process. Dev and test only. |
| Lost refresh reply | If a refresh reply is lost, the next refresh uses the old token, which looks like reuse (ADR-006). The session ends and the person signs in again with a code. |
| Android SMS autofill | The code field uses the one-time-code autofill hint (iOS Messages, and Android autofill services). The Android SMS Retriever / User Consent API isn't used: it needs the app's signing hash in the text, which is only known once the Play upload key exists. |
| Offline launch | With no connection at launch, the app shows "Couldn't connect" and a retry instead of opening. Tokens are kept. |
| Desktop dev builds | Windows and macOS development builds report their platform as `WEB` (the API accepts Android, iOS and Web). |
| Pending users have only Appearance | The waiting screen has "Check status", "Sign out", the theme switch and an Appearance sheet (light, dark or the phone's setting). Notification and other settings wait for approval. |
| No Firebase project yet | Pushes run end to end in development with `PUSH_PROVIDER=log` (written to the API log) and in tests through fakes. Real pushes need a Firebase project: `FCM_SERVICE_ACCOUNT_JSON` on the API and the `FIREBASE_*` keys in `apps/mobile/config/<env>.json`. Without them, notifications still appear in the in-app list. |
| iOS push needs the Apple account | The Push Notifications capability and an APNs key uploaded to Firebase come with the Apple developer account (Phase 8). Until then iOS gets in-app notifications only. |
| Retention defaults need sign-off | The cleanup job applies the retention settings (Phase 8). The defaults (365/90/365/180 days) are proposals; confirm them with the client and match the privacy notice. |
| Opening the phone's settings | When notifications are turned off, "Open phone settings" opens the app's notification page (a small platform channel, `musa/phone_settings`, no plugin). The Android side is built and unit-tested through a fake; the iOS side is written but not built (needs a Mac). It can only be tried on a device with a Firebase build, because without Firebase the row says "Not available". |
| Reminders and settings changes | Changing the reminder offsets re-plans reminders for classes in the next 7 days at once; later classes pick the change up from the sweep. |
| Append-only is not tamper-proof | The trigger stops the app from editing audit rows. It doesn't stop the database owner, who can drop the trigger. |
| pg warning in group tests | Some group integration tests log a `client.query() when the client is already executing a query` deprecation warning from `pg`. Prisma's pg adapter loads relations in parallel inside a transaction; results are correct. Revisit when the adapter changes. |
| Removed students in the app | Admins see "Past students" on a group (who removed them, when and why). Instructors see current students only. |
| Join check reveals a class exists | Anyone signed in who has a class's ID gets an answer from `POST /meetings/:id/join` (404 only if it doesn't exist). Someone outside the group without a valid code is told the code is wrong, not that they aren't in the group. |
| Archiving a group | Archiving cancels the group's upcoming classes and is refused while one is live. Restoring the group doesn't bring them back. |
| Capacity | "Full" counts open attendance sessions, which come from LiveKit's webhooks. A server LiveKit can't reach (a developer PC on Cloud) never records any, so there no class is ever full. |
| Code shown once | A host who loses a code must make a new one, which stops the old one for everyone. |
| Clock-change hours | A class can't start in the hour the clocks go forward (the form says so). For the repeated hour in October, the first (BST) one is used. |
| Privacy text needs the owner | The notice (app and web page) matches what the app does on 15 December 2026. It still needs the legal name, address, privacy contact, ICO number and a legal review ([UK_GDPR.md](UK_GDPR.md) §5). |
| iOS builds need the Apple account | TestFlight, the iOS push key and signing wait for the Apple Developer account and a Mac. Nothing iOS-specific has been built or run on a device in this phase. |
| One database role | The app and migrations use the same Neon role (the branch owner). A separate least-privilege runtime role is a later hardening step. |
| Export is admin-only | Students can delete their own account in the app, but a copy of their data goes through an admin, who uses Export. |
| Local images | The Phase 8 Docker test left `musa-api:local` and `musa-migrate:local` (about 2.4 GB) on the development machine. Remove them with `docker image rm musa-api:local musa-migrate:local` when not needed. |
| Spike token route | The spike screen is gone (Phase 10). `POST /api/v1/dev/livekit/token` and the admin webhook list stay behind `LIVEKIT_SPIKE_ENABLED` until no longer useful; keep it off on servers. |
| Android foreground service | Screen share keeps `flutter_background` for the media-projection service. The Play declaration is written in [STORE_RELEASE.md](STORE_RELEASE.md) §6; it also needs a short video from a real phone. |
| Microphone in the background | The camera turns off in the background; the microphone keeps the connection but Android may give silence without a microphone foreground service. Students mostly listen, so this waits for the device tests. |
| iOS screen share | Needs the broadcast extension added in Xcode (a Mac and the Apple account). Until then the share button is Android only. |
| Chat is not kept | Class chat lives only on the phones in the room; someone who joins late doesn't see earlier messages. |
| Gradle Kotlin-plugin warning | `flutter_background` and `flutter_webrtc` use the older Kotlin Gradle plugin; Flutter warns future versions may refuse them. Check on each Flutter upgrade. |
| Local LiveKit image | `livekit/livekit-server` and `livekit/livekit-cli` images (a few hundred MB) are now on the development machine. |
| Debug cleartext | Android debug builds allow plain HTTP/WS to any address (LAN testing of the spike). Release builds are unchanged. |
| Lost "left" webhooks | LiveKit retries a webhook, but the receiver only accepts events up to 5 minutes old (replay protection). A "left" event lost for longer leaves that interval for an admin to review (it never counts invented time). |

## Phase 11: Moderation and attendance (code complete; phone checks outstanding)

### Done

- **Host controls** (class hosts and admins, live classes only, audited): lock and unlock, mute
  one student or everyone, block or allow a student's mic, camera or screen share, remove, remove
  and block, let back in. Hosts can't be targets. Blocks and bans are saved before LiveKit is told,
  so they hold at the next join even when LiveKit doesn't answer (503; repeating is safe).
- In the app: the People list opens a student's controls; "More" has the class controls. Students
  are told when they are muted, blocked or removed, and can't turn a blocked mic back on.
- **Attendance** in the app: a student's own history (S7); for instructors and admins, classes with
  totals, each class's students, and each student's joins and leaves (I9, I10, A9). Admins correct or
  add a time with a reason. New entries are named in the activity log.
- **Room guard** (new, fixes a real hole): LiveKit lets a removed person back in with a room ticket
  that hasn't expired, and a suspended person stayed connected until the class ended. Access is now
  checked again on every join, on every change that could end it, and every 2 minutes. See
  AUTHORIZATION §7.
- Migration `20261215120000_moderation` (new restriction types). Not applied to staging. No new
  environment variables.

### Checked on a real local LiveKit server (2026-12-15)

- A scripted class with three students: 20 of 20 checks passed (sound, chat, mute, block, unblock,
  mute all, lock, remove and block, an old ticket being thrown out again after 0.2 s, let back in, end).
- The app itself as host of a live class (browser build, because this PC has too little free memory
  for the emulator and a class together): mute, block, remove and block, lock, mute all, end, then the
  class's attendance. It showed one bug, now fixed: the host's label didn't fit on a small tile.
- **Exit check passed:** recorded attendance was 102 s for 102 s observed, 100 s for 94 s with a crash
  and reconnect (LiveKit keeps a dropped person for up to 20 s), and 12 s for 13 s.

### Left

- The same on real phones, with the Phase 10 device checks (video, screen share, iPhone).
- ~~The client's minimum attendance percentage~~: 10% (2026-12-16), the default on every server.
- A locked class also refuses a student who dropped out fully; a host has to unlock it.
- Waiting room, raise hand and reactions (P1) are not built: not approved (A11).

## Phase 12: Hardening and store release (done here; accounts, phones and sign-offs outstanding)

Done before Phase 13 (the website), so the final tests and store builds repeat after it.

### Done

- **Security** ([SECURITY.md](SECURITY.md) §7, §9): all 15 scenarios automated, plus checks over every route and
  the logs. Dependencies and secrets clean.
- **Load** ([CAPACITY.md](CAPACITY.md)): 150 people signed in, browsed and joined with no failures. Video was clean
  up to 25 on one PC; **150 is not proven** and needs the real video server. Fixed: rare dropped connections between
  Caddy and the API, and a refresh limit that one shared Wi-Fi could reach.
- **Accessibility:** every screen and sheet, light and dark, at 200% text, with labels, contrast and touch sizes
  checked by tests. Fixed: buttons that a screen reader announced but could not press (microphone, camera, Leave,
  country picker, notifications), and motion that ignored "reduce motion".
- **Account deletion** (`DELETE /auth/me`; Settings → Delete account, and on the waiting screen). Both stores require
  it. Students and applicants only; the school closes staff accounts.
- **UK GDPR** ([UK_GDPR.md](UK_GDPR.md)): the export was missing attendance; erasing left names in the activity log.
  Both fixed. Privacy notice rewritten for live classes. Retention and provider agreements listed for the client.
- **Operations** ([RUNBOOKS.md](RUNBOOKS.md)): lost phone, outage, data breach, changing each key, outgrowing free
  plans, restoring. Backup, restore and release rehearsed on the development PC.
- **Stores** ([STORE_RELEASE.md](STORE_RELEASE.md)): listing text, privacy forms, permissions, declarations, review notes.
  A release build works. iPhone keeps class sound when locked (`audio` background mode; untested).
  Android's cloud copy of app data is off.

No new environment variables. Two migrations to reach staging with the next deploy:
`20261215120000_moderation` and `20261215150000_audit_erasure`.

### Left: needs the product owner

1. **Decide:** how store reviewers sign in (STORE_RELEASE §2); retention times; the
   app's ID, which can't change after the first upload.
2. **Provide:** legal name, address, privacy contact, ICO number, support email. (Every student is 18 or over: confirmed 2026-12-16.)
3. **Open:** the production servers and accounts, and later Apple and Google Play.
4. **Test with phones:** [BETA_CHECKLIST.md](BETA_CHECKLIST.md), including sound in the background and iPhone.
5. **Repeat on real servers:** the video load test, one deploy, and a restore.
6. **Sign off** the capacity profile (CAPACITY §5) and have the privacy notice reviewed.

## From the first two-phone test: photos and the class notification (2026-12-15)

- **Profile photos are shown to others**: people lists, groups, a class's host, attendance, pickers, admin records, the
  live room (camera off) and Home. Initials show without one. A photo goes only where the person's name already goes.
  In the API, `PersonRef` (name only) stays for "approved by" and the like; `Person` adds `photoUrl`, a link valid for
  an hour. The room ticket carries a 12-hour link in the server-set `photo` attribute.
- **Class notification**: Android pushes are now data only, and the app draws them (`PushReceiver.kt`,
  `ClassNotifications.kt`): road artwork, "Live now" with a running timer, and **Join**, which opens the code screen.
  Reminders use the same card. One notification per class; it goes away when the class is over.
  With the app open, the same card slides in at the top (`push_banner.dart`). iPhone still shows Apple's plain one.
- **Update order:** app versions from before this change show nothing for the new pushes on Android, so testers need
  the new build before the new worker is deployed.
- Photos need object storage (`STORAGE_PROVIDER` and the `S3_*` settings, [ENVIRONMENT.md](ENVIRONMENT.md)). Without it
  uploads answer 503 and everyone shows initials.

## Phase 13: Join-a-class website and class links (code complete; domain, store accounts and phones outstanding)

Decisions: [ADR-011](decisions/ADR-011-join-website-and-links.md), with changes to ADR-002, ADR-006 and ADR-007.

### Done

- **One message for everyone.** *Share link and code* on a class gives a link and a code, any time, to its hosts and
  admins. The link opens the app where it is installed and set up, otherwise the website. The code works in both.
- **API:** joining with only a code; showing a code again (kept encrypted); website sign-in with the long-lived
  token in a cookie the page can't read. Every join still goes through the same `checkJoin()`.
- **One device at a time** covers the website too. A website closed for 30 minutes no longer blocks the app.
- **App:** *Join with a code* on Home and Classes; links that wait through sign-in and approval.
- **Website** (`apps/web`): code, sign-in, asking for approval, camera check, waiting, class room with chat, people,
  grid and screen sharing from a computer. Hosts can start, control and end a class. Light and dark, phone and laptop.
- **Hosting:** Caddy serves the website on its own address next to the API; codes stay out of its logs; the deploy
  switches the website only after the new API is healthy. CI builds and tests it.

### Found by the tests and fixed

- A camera that stopped by itself (unplugged, or taken by another app) was reported as "A host turned off your camera",
  and one that stopped on the check page was still shown as on. Both now say the camera stopped.

- A camera in use by another app said "Blocked. Allow it from the icon beside the address". It now says to close the
  other app.

### Tried for real (2026-12-16, on the development PC)

One class, the instructor in the Android app (emulator) and a student in Chrome, with the same link:

- The link, tapped signed out with the app closed, was kept through sign-in and found the class.
- The student waited on the website and went in by itself when the instructor started the class.
- Video both ways, chat both ways, a mute from the phone, and ending the class for everyone.
- With the same link: waiting for approval, refused; suspended, refused; already signed in on the app, refused.

Sound was not listened to: neither side had a real microphone.

### New settings

`WEB_BASE_URL` (API and app builds), `WEB_DOMAIN` (server), `JOIN_HOST` (iPhone builds), optional GitHub variable
`LIVEKIT_HOSTS`, and `apps/web/app-links.json`. None is secret. Steps: [ENVIRONMENT.md](ENVIRONMENT.md) §1.1, §2–4.1 and
[DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md) §7.1. Migration to deploy: `20261215200000_join_website`.

### Left

1. **A domain** for production, with DNS for `join`. Staging can use a second free DuckDNS name
   ([SETUP_GUIDE.md](SETUP_GUIDE.md) step 7).
2. **The Android signing fingerprint**, so links open the app; **an Apple Developer account** for the same on iPhone.
   Until then links open the website.
3. **The website on real iPhones and Android phones** (Safari has not been tried), and BETA_CHECKLIST 3.5–3.11.
4. Codes made before this phase can't be shown again: the app offers *Make a new code*.

## Audit of Phases 1–13 (2026-12-16)

A read through the code of every phase, with the existing tests, then fixes with new tests.

### Fixed

- **In-app video could not be switched on.** It is off on a new installation, and its switch in *Platform settings* was
  still disabled from before Phase 10. It works now. **Switch it on once for each server**, after the LiveKit keys
  are in place (DEPLOYMENT_RUNBOOK §13).
- **A class running late locked people out.** From its planned end nobody, the host included, could join or come back,
  and it moved to *Past*, though it was still live. A live class now stays open and under *Upcoming* until it ends,
  at most `MEETING_AUTO_END_GRACE_MINUTES` after its planned end. The app shows "was due to end".
- **Attendance:** someone who joined at the moment the 2-minute check ran could be marked "to check" with no time.
- **Push:** a long announcement, in Bengali or Arabic for example, could pass FCM's 4 KB limit, and that error made the
  API stop using the phones' tokens. The push is now cut to 300 characters (the app has the whole text), and only an
  error about the token itself drops the token.
- **Push after expiry:** a phone whose sign-in had run out kept getting pushes. It no longer does.
- **App and website:** a connection lost while the camera or microphone was starting forgot the person's choice.
- **Website:** an account suspended while the page was open saw the code form again instead of the reason.

### Polish (the look is unchanged)

- App: phone numbers stay on one line in *My profile* and a person's details; secondary buttons and grey labels have
  the cards' silver rim, so they show on the light page; roles no longer break after a dot in *People*.
- Website: space above a suspension reason, the phone number on one line, the chat's send button level with its field,
  initials clear of the name on small tiles.

### Known and left

- Starting a *scheduled* class sends students no "Live now" notification; only *Start a class now* does. Students get
  the reminders. To decide with the school.
- A background job that fails because the worker crashed twice while running it is not picked up by the 15-minute
  sweep until its failed copy expires (7 days).

## Update screen (2026-12-16)

An app older than the server allows shows only "Update the app", with a button to its store page. The server's answer
is `GET /app/versions`, from four new settings: `ANDROID_MIN_BUILD`, `IOS_MIN_BUILD`, `ANDROID_UPDATE_URL` and
`IOS_UPDATE_URL` ([ENVIRONMENT.md](ENVIRONMENT.md) §1.1). How to use it: [RUNBOOKS.md](RUNBOOKS.md) §7.

- The app asks at launch and each time it is opened again. It never interrupts a class: the screen waits until the
  person has left. If the server can't be asked, the app opens as usual.
- Tried on the Android emulator: the screen showed, its button opened the link outside the app, and once the server
  allowed the build again the app went back to Home, still signed in. Not tried on an iPhone.
- **It must be in the first version people install.** Copies without it can't be told to update.

## The two OVHcloud servers (2026-12-16)

Setup files for both, rehearsed on two pretend servers in Docker. **Not yet run on the real ones.**

- **App server:** images are built for Intel/AMD. Pushing to `main` no longer fails while there is no server: it builds
  the images and skips the deploy.
- **Video server** (`infra/video`): LiveKit 1.14.1 behind Caddy, with a way in for networks that allow only port 443.
  Attendance messages are set up by the files.
- **`bootstrap-vm.sh`** now takes `app` or `video`. Fixed on the way: Ubuntu's cloud image turns SSH passwords back on
  in a file that was read before ours, so they would have stayed on; and it refuses to run before your own key is there.
- **Privacy notice** (app and web): OVHcloud in Germany replaces Oracle in London, and LiveKit is no longer a company that
  receives data.
- New settings: the seven in [ENVIRONMENT.md §2.1](ENVIRONMENT.md), and `LIVEKIT_HOSTS` in GitHub is now needed.

Results: [DEPLOYMENT_RUNBOOK.md §15](DEPLOYMENT_RUNBOOK.md).
**Still to do on the real servers:** the setup, a class with real phones, and the 60-person load test (runbook §13.2).

## Admin on the website, and staff on two devices (2026-12-21)

Phase 14 in plan.md. **Built and tested on this computer; not live yet.**

- **App:** a Classes tab for admins.
- **Website:** every admin control in the app, at `/admin`, for admins only, and a sign-in page with a picture. The API
  refuses everyone else, with an allow list (`website-access.ts`).
- **Signing in:** instructors and admins can use one phone and one browser together. Students are unchanged.
- **Tried in Chrome against the local server:** every admin page in light and dark, laptop and phone size, with an
  accessibility check on each; approving, rejecting, adding a person and a group, enrolling, scheduling, editing,
  cancelling, starting, entering, leaving and ending a class, an announcement and the settings.
- **To go live:** the migration `20261221120000_staff_app_and_web` runs with the deploy. Release the API before the new
  app. No new settings. Staff who are already signed in need to do nothing.
- Not tried: a real phone and a computer signed in together, and Safari or Firefox.
