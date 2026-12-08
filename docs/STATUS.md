# Delivery status

Phases are defined in [plan.md](../plan.md) §5.

## Phase 0: Decisions and setup

Done: docs reviewed and conflicts resolved; decisions D1–D10 recorded; ADR-005 to ADR-009
written in [docs/decisions](decisions/).

Still open (none block current work):

- **A2 join codes:** confirm the questions in [ADR-007](decisions/ADR-007-join-code-policy.md)
  before Phase 6.
- **Outside accounts:** Neon, Oracle Cloud, Cloudflare, Firebase, an SMS provider, Apple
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

- Run the app on an Android emulator and an iOS simulator (iOS needs a Mac).
- Profile the circular reveal on a mid-range Android phone (`flutter run --profile`) and
  confirm no dropped frames.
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

## Phase 5: Courses, groups, enrolments and assignments (complete; device demo outstanding)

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
- Outstanding: the exit demo on a phone against the real API (admin builds a course and group,
  enrols a student and assigns an instructor; the student and instructor see it after signing
  in).

## Decisions to confirm

| Item | Notes |
| --- | --- |
| Dark palette | Proposed values in `apps/mobile/lib/core/theme/tokens/primitives.dart`, all checked for WCAG AA (text ≥ 6.3:1, input borders 5.2:1, status text ≥ 7.2:1). Review them in the gallery's Theme section; sign-off needed before Phase 3 (plan.md §9 Q8). |
| App name | Launcher label is "Musa Theory". The logo says "Musa Driving Theory **Training** Center"; the docs say "**Practice** Center". Confirm the official name. |
| App IDs | Android `com.musadrivingtheory.musa_theory` and the matching iOS bundle ID are placeholders. Confirm before the first store upload (Phase 8). |
| Small logo | The badge's lettering is unreadable at launcher size and in notifications. A simplified mark would read better there; Android notification icons must be a single-colour silhouette, so Phase 7 needs one anyway. |
| Join codes | See ADR-007 (before Phase 6). |
| Token lifetimes | See ADR-006 (before release). |
| Rate-limit values | Starting values in `apps/api/src/config/rate-limits.ts`, for example 5 OTP requests per phone per hour and 10 per day. Tune them against real usage before release. |
| School contact details | Settings → Help says "speak to your instructor or the school office" because the docs give no phone number or email. The blocked screens also say "contact the school". Add the real details once the client provides them. |
| Country list | The phone screen lists the UK first, then 22 countries chosen as likely for students. Typing `+` and the full number works for any other country. Confirm the list with the client. |
| Lost sign-in reply | If the app never receives the answer to a correct code (connection drops at that moment), the server has a full session the phone doesn't know about, and D4 blocks the next sign-in until an admin ends it from Devices and sessions. This follows D4 strictly; the alternative is to let a new sign-in replace a session that has never been refreshed. |
| Approval needs a new sign-in | A waiting user's limited session isn't upgraded on approval. The app sees ACTIVE and asks the person to sign in again, which gives a full session through the normal one-device check. |

## Known limitations

| Item | Notes |
| --- | --- |
| CI not yet run | The workflow is written but the repo has no GitHub remote yet. |
| Logo vs monochrome UI | The logo is used as an image only; its colours don't enter the UI palette. |
| Local PostgreSQL port | Docker PostgreSQL runs on **5433**, because a PostgreSQL install on this machine already uses 5432. |
| Accessible colours | Design.md's semantic colours fail 4.5:1 as text on their soft backgrounds, its border colour fails 3:1 on inputs, and its tertiary grey fails as hint text. Darker `*Text` variants, a stronger input border, and secondary-grey hints are used instead. |
| Native flavours | Separate dev/staging/prod app IDs and icons on one phone are deferred to Phase 8. |
| Attendance rules | Assumption A4 needs the client's confirmation before Phase 11. |
| No SMS in production yet | Production defaults to `SMS_PROVIDER=none`: the API starts and logs an error, and sign-in codes return `503` until a real provider is added (plan.md A7, Phase 8). |
| Dev mailbox is in memory | Texts in `GET /api/v1/dev/sms` are lost on restart and are per process. Dev and test only. |
| Lost refresh reply | If a refresh reply is lost, the next refresh uses the old token, which looks like reuse (ADR-006). The session ends and the person signs in again with a code. |
| Android SMS autofill | The code field uses the one-time-code autofill hint (iOS Messages, and Android autofill services). The Android SMS Retriever / User Consent API isn't used; it needs the app's hash in the text and comes with the real SMS provider (Phase 8). |
| Offline launch | With no connection at launch, the app shows "Couldn't connect" and a retry instead of opening. Tokens are kept. |
| Desktop dev builds | Windows and macOS development builds report their platform as `WEB` (the API accepts Android, iOS and Web). |
| Pending users have no Settings | The waiting screen offers only "Check status" and "Sign out". The theme follows the saved choice, or the phone's setting by default. |
| Join-code rules | The "one active code per meeting" index and the rotate policy wait for A2 (Phase 6). |
| Outbox not dispatched | Events are written and queued, but nothing processes the `outbox` queue or re-sends stuck rows yet (Phase 7). |
| Append-only is not tamper-proof | The trigger stops the app from editing audit rows. It doesn't stop the database owner, who can drop the trigger. |
| Pre-existing format warning | `prettier --check` flags `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`, which isn't part of this project's code. Add `.github/modernize/` to `.prettierignore` or delete the folder. |
| pg warning in course tests | Some course integration tests log a `client.query() when the client is already executing a query` deprecation warning from `pg`. Prisma's pg adapter loads relations in parallel inside a transaction; results are correct. Revisit when the adapter changes. |
| Group search | Searching groups matches the group's name only, not its course's name. |
| Removed students in the app | The API keeps removed enrolments and lists them with `status=ALL`, but the app shows only current students. |
| Classes tabs | The student and instructor Classes tabs are still placeholders until the timetable (Phase 6). |
