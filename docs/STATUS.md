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
  dark, Android 12+ and earlier, iOS) and the start screen.
- Start screen with a live API connection check; dev-only component gallery with the theme
  toggle, the Appearance group and colour swatches for palette review.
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

## Known limitations

| Item | Notes |
| --- | --- |
| CI not yet run | The workflow is written but the repo has no GitHub remote yet. |
| Logo vs monochrome UI | The logo is used as an image only; its colours don't enter the UI palette. |
| Local PostgreSQL port | Docker PostgreSQL runs on **5433**, because a PostgreSQL install on this machine already uses 5432. |
| Accessible colours | Design.md's semantic colours fail 4.5:1 as text on their soft backgrounds, its border colour fails 3:1 on inputs, and its tertiary grey fails as hint text. Darker `*Text` variants, a stronger input border, and secondary-grey hints are used instead. |
| Native flavours | Separate dev/staging/prod app IDs and icons on one phone are deferred to Phase 8. |
| Attendance rules | Assumption A4 needs the client's confirmation before Phase 11. |
| No routes use the new auth yet | `authenticate`, the policies and the rate limiter are tested but not mounted on any endpoint. Phase 3 adds the `/auth` routes. |
| Join-code rules | The "one active code per meeting" index and the rotate policy wait for A2 (Phase 6). |
| Outbox not dispatched | Events are written and queued, but nothing processes the `outbox` queue or re-sends stuck rows yet (Phase 7). |
| Append-only is not tamper-proof | The trigger stops the app from editing audit rows. It doesn't stop the database owner, who can drop the trigger. |
| Pre-existing format warning | `prettier --check` flags `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`, which isn't part of this project's code. Add `.github/modernize/` to `.prettierignore` or delete the folder. |
