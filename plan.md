# Musa Driving Theory Training Center — Delivery Plan

**Client:** driving school based in **London, United Kingdom**. Testing also happens from Bangladesh.
**Scope of this plan:** Backend (API + worker) and the Flutter app (Android + iOS).
**Website:** a small Next.js site only for joining a class from a link or code (Phase 13, planned 2026-12-15). It is not a web version of the app, with one exception for admins: since 2026-12-21 every admin control is also on the website (Phase 14).
**Last updated:** 2026-12-08
**Source documents:** everything in `docs/` and `docs/decisions/` (ADR-001 to ADR-004).

---

## 1. What we are building

A private online theory-class platform for a UK driving school. Students register with their phone number (OTP), an admin approves them, and they join live theory classes for the groups they are enrolled in. Instructors run the classes and moderate participants. Admins manage everything, and can also do anything an instructor can.

**The Flutter app is the home for all three roles:** Student, Instructor and Admin. There is no separate admin web panel in this plan.

**Build order (decided 2026-12-08):** first the whole platform **without video**: accounts, approvals, courses, groups, scheduling, join codes, notifications, settings, and an internal beta. **Live video (LiveKit) and everything that depends on it** (meeting room, screen sharing, in-room moderation, attendance) comes in the later phases.

---

## 2. Decisions locked for this plan

### 2.1 Confirmed by the product owner

| # | Decision | Effect |
|---|---|---|
| D1 | **Visual design follows `Design (1).md` exactly:** neutral canvas, white cards, black primary actions and semantic colors only. The PRD green/mint palette is **not** used. | Flutter theme is built from the Design.md tokens. |
| D2 | **One Flutter app for Student, Instructor and Admin.** All admin work (approvals, users, courses, groups, enrollments, assignments, settings, logs) happens in the app. | Admin screens become part of the Flutter scope. PRD §7.4 ("Administrator web screens") is superseded. |
| D3 | **Instructors teach from phone/tablet.** Screen sharing is required in the app on Android (MediaProjection) and iOS (Broadcast Upload Extension). | Proven in the video spike (Phase 9) before the meeting room is built. |
| D4 | **Lost device recovery is admin-only.** A user blocked by `ACTIVE_SESSION_EXISTS` must contact an admin, who revokes the old session in Device & Session Management. | No self-service "sign out other device". The blocked screen shows clear "contact the school" guidance. |
| D5 | **Admins can do all instructor jobs**, platform-wide and not limited to assigned groups. | The authorization policy treats ADMIN as a manager of every group and meeting. Admins can host meetings. |
| D6 | **Backend and Flutter app first; website later.** | The website is Phase 13: joining classes only. It was planned between Phases 11 and 12; Phase 12 was then done first, so its final tests repeat afterwards. The aim was that the links and the site are covered by final testing. |
| D7 | **The client is in London, UK.** | UK defaults for phone numbers and time zone; London hosting region; UK GDPR (see §2.5). |
| D8 | **Video/LiveKit comes later.** The non-video platform is built and beta-tested first. | Phases 1–8 have no video; Phases 9–12 add it. |
| D9 | **Free providers for roughly the first 6 months**, then re-evaluate using real traffic. | Hosting plan in §3.2; the system is designed to stay inside free-tier limits. |
| D10 | **Light mode and dark mode for the whole app**, switched by an animated toggle. The new mode is revealed by a **circle that grows from the bottom-left corner of the screen and finishes at the top-right corner** (2026-12-08). | Every token and component is built for both themes from Phase 1. Full spec in §2.6. |

### 2.2 Taken from the newer architecture documents

The PRD and techspec are older and conflict with the newer architecture docs in places. Where the newer docs say "confirmed" or "accepted", this plan follows them:

| Topic | PRD / techspec said | Newer docs say (followed) |
|---|---|---|
| Registration | Admin creates or invites accounts; self-registration TBD | **Students self-register (phone + OTP) and stay `PENDING_APPROVAL` until an admin approves them** (SYSTEM_ARCHITECTURE, AUTHENTICATION) |
| Sessions | Don't enforce one device until confirmed | **One active session per user across all platforms; a second login is rejected with `409 ACTIVE_SESSION_EXISTS`** (ADR-002). Since 2026-12-21, instructors and admins may have one on the app and one on the website (Phase 14) |
| Meeting entry | Link + auth + enrollment | **Join code + auth + active account + enrollment/access + not restricted + capacity** (AUTHORIZATION §7) |
| Account states | `INVITED`, `PENDING_APPROVAL`, `ACTIVE`, `SUSPENDED`, `DEACTIVATED` | `PENDING_APPROVAL`, `ACTIVE`, `REJECTED`, `SUSPENDED`, `DEACTIVATED`. Instructor and admin accounts are created by an admin directly as `ACTIVE`. |
| Architecture | — | Modular monolith + separate BullMQ worker (ADR-001); PostgreSQL is the source of truth (ADR-004); LiveKit for media (ADR-003) |

### 2.3 Working assumptions (my defaults; tell me if any are wrong)

| # | Assumption | Status |
|---|---|---|
| A1 | The **first admin** is created by a seed/CLI script (`pnpm admin:create --phone ...`). After that, admins create instructors and other admins in the app. | Default |
| A2 | **Join codes:** one code is auto-generated when a meeting is created and shown once to the creator. It is reusable by eligible students and expires when the meeting ends. Admins can rotate or revoke it; the meeting's instructor can also rotate it, which creates a new visible code. Only the hash is stored. Hosts (the assigned instructor and admins) don't need a code. **Changed for Phase 13 (2026-12-15):** hosts can see and share the code and link again at any time; the code is also stored encrypted. | **Confirm before Phase 6.** API_DESIGN lists rotate as admin-only. |
| A3 | A meeting targets **one group** (`meetings.group_id`). A student **may be enrolled in more than one group.** | Default (DATABASE_DESIGN §7) |
| A4 | **Attendance:** the threshold `T` is a platform setting, 10% by default. If an admin clears it, results show as "pending". The proposed denominator is **actual live duration (start → end)**. Instructors and admins are excluded from student attendance. | Built as proposed (2026-12-15). `T` = 10% (client, 2026-12-16). **Client to confirm** any reconnect grace period. |
| A5 | **Time zone:** store UTC; display and validate in **`Europe/London`**, including the GMT ↔ BST clock changes. **Phones:** stored as E.164 with **UK (+44) as the default country** in the input. Other countries are allowed, so Bangladesh testers can sign in. | Default (D7) |
| A6 | **Token lifetimes** (configurable): access token 15 minutes; refresh token 30 days with rotation; LiveKit token 10 minutes (reconnects call the join endpoint again). | Must be approved before release (ADR-002) |
| A7 | **SMS:** an `SmsProvider` interface. In development, a console adapter logs "OTP sent" without the code; the code is visible only in a dev-only mailbox endpoint that is disabled in production. Staging/production use a **UK-capable provider** (e.g. Twilio Verify or Vonage), chosen in Phase 8. **This is never free:** it is paid per message. | Provider TBD |
| A8 | **LiveKit:** LiveKit Cloud (free Build plan) for the spike and testing. Real 150-student classes need a paid plan or self-hosting, decided with the client in Phase 9. | Video budget TBD |
| A9 | **Chat** is meeting-wide only and carried over LiveKit data/text streams. It is not stored on the server in Release 1. | Default (PRD MTG-07) |
| A10 | **"Notifications Management" (admin)** means admins can send announcements to everyone or a group (push + in-app; one course, so no course audience) and see delivery status. | Default, from your screen list |
| A11 | **Waiting room, raise hand and reactions** are P1. They are built in Phase 11 only if approved by then. | Pending approval |
| A12 | **Recording, private chat, co-hosts, payments, attendance export (P2)** are not built. | Out of scope |
| A13 | **Profile photos** are optional and stored in Cloudflare R2 (private bucket, signed URLs). Only the file key is stored in Postgres. | Default |

### 2.4 UI build rule: always use the design skills (product owner instruction, 2026-12-07)

Every piece of UI work (new screens, components, restyles, motion, reviews) **must use the available design skills**. This is not optional and applies to every phase that touches UI.

| When | Skill(s) to use |
|---|---|
| Before designing any screen or component | `ui-ux-pro-max` (UX guidelines, layout, accessibility, Flutter stack guidance) |
| Building the design tokens and component library (Phase 1) | `design-system`, `ui-ux-pro-max` |
| Polishing surfaces, radii, shadows, icon states, optical alignment | `better-ui` |
| Screen design, critique and finish quality | `impeccable`, `frontend-design` |
| Transitions, micro-interactions, motion | `design-motion-principles`, `animate` |
| Before closing a UI phase | `design:accessibility-review`, `design:design-critique` |
| **Website only (Phase 13):** animated React components | **React Bits** (React/Next.js library, not usable in Flutter; not yet installed as a skill), plus `ui-styling`, `vercel-react-best-practices` |

Guardrails:
- **`Design (1).md` stays the authority (D1).** Skills improve how it's applied. They must not bring in other palettes, gradients, neon colors or a second icon family.
- Skill output that targets web (Tailwind, shadcn, CSS) is translated into the Flutter design tokens. Web code is never copied into the app.
- Each UI phase's exit gate includes a skills pass: the screens are reviewed with the skills above and the Design.md §14 checklist.

### 2.5 UK requirements (D7)

- **Data protection (UK GDPR + Data Protection Act 2018):** collect only what's needed; a privacy notice in the app and the store listings; documented retention periods; a data processing agreement with each provider (Neon, Cloudflare, Oracle, Firebase, SMS, LiveKit); user data requests handled by admins.
- **Data location:** all hosting in **London (`eu-west-2` / `uk-london-1`)**, or the EU jurisdiction where London isn't offered (R2).
- **Clock changes:** class times, reminders and calendars must be correct across GMT ↔ BST changes, with dedicated tests.
- **Language:** UK English throughout the app ("enrol", "colour", 24-hour or 12-hour time per UK convention, dates as DD/MM/YYYY).

### 2.6 Light / dark mode with an animated circular reveal (D10)

**What the user sees**
1. The user taps the **theme toggle** (sun ↔ moon).
2. The toggle animates itself: the thumb slides across, and the sun icon rotates and morphs into the moon (or back).
3. At the same moment the **new theme is revealed by a circle that starts at the bottom-left corner of the screen** and grows until it covers the **top-right corner**. The whole screen (app bar, content, bottom nav) changes inside the circle; outside the circle the old theme stays until the circle passes.
4. When the circle reaches the top-right corner the switch is complete, and the status bar and Android navigation bar icons flip to match.

**Where the toggle lives**
- **Settings (S9)** for every role, under an "Appearance" section, as the main control.
- A compact icon version in the **top bar of each role's dashboard** (S1, I1, A1) for quick access.
- Both controls drive the same state, so they always agree.

**Modes and persistence**
- Three options: **Light**, **Dark** and **System** (follows the phone's setting). Default on first launch: **System** *(confirmed by the product owner, 2026-12-08)*. The quick toggle flips between Light and Dark; the "System" option lives in Settings.
- The choice is saved on the device (`shared_preferences`) and applied before the first frame, so the app never flashes the wrong theme on launch. It is a device preference, not stored on the server.
- When the mode is **System** and the phone changes theme, the app switches without the circle animation (the user didn't tap anything).

**Dark palette (derived from Design.md, D1)**
- Design.md only defines light tokens, so the dark theme is built from the **same token names** with dark values. No new hues, gradients or accent colours are added.
- Mapping: `canvas` → near-black, `surface` → dark grey card, `surface-secondary/tertiary` → slightly lighter greys, `text-primary/secondary/tertiary` → white and lighter greys, `separator`/`border` → low-contrast dark greys. **Primary actions invert:** white button with a black label (the dark-mode equivalent of "black primary actions").
- Semantic colours (`success`, `info`, `warning`, `danger`) keep their meaning; their values and `*-bg` surfaces are adjusted so text and icons meet **WCAG AA contrast** on dark surfaces.
- The single shadow from Design.md is replaced by a subtle surface-lightness step in dark mode (shadows don't read on dark backgrounds).
- The exact hex values are proposed in Phase 1 and **signed off by the product owner** before Phase 3 (§9 Q8).

**How it's built (Flutter)**
- `ThemeController` (Riverpod) holds `ThemeMode` + persistence; `MaterialApp` gets `theme` and `darkTheme` built from the token sets, with a `ThemeExtension` for the Design.md tokens so widgets never hard-code colours.
- **Circular reveal technique:** on tap, capture the current screen as an image (`RepaintBoundary.toImage` on the app root), switch the theme underneath, and place the captured old-theme image on top in an `Overlay`. Animate a `ClipPath` on that image that **cuts out a growing circle** centred at the bottom-left corner `(0, screenHeight)`. The end radius is the screen diagonal `√(w² + h²)`, so the circle reaches the top-right corner exactly when it finishes. The overlay is then removed.
- **Timing (set with the `animate` and `better-ui` skills, 2026-12-08):** the toggle answers first: thumb slides in 250 ms (`cubic-bezier(0.23,1,0.32,1)`) while the sun cross-fades into the moon (scale 0.25 → 1, quarter turn, 300 ms). Then the circle reveal runs for 500 ms with a strong ease-in-out (`cubic-bezier(0.77,0,0.175,1)`); 600 ms was above the skill's limit for screen-sized UI motion. Running them one after the other keeps the tap's feedback visible, because the old-theme snapshot would otherwise cover the toggle. Under reduce motion the reveal is a 200 ms cross-fade and the toggle doesn't slide or rotate. Theme colour tweening is turned off (`themeAnimationDuration: Duration.zero`) so nothing smears under the reveal.
- **Guarding:** taps on the toggle are ignored while a transition is running; the overlay ignores pointer events so nothing underneath is tapped by accident; the captured image is disposed after use.
- **Reduce motion:** if the OS "reduce motion" / "remove animations" setting is on (`MediaQuery.disableAnimations`), the circle is skipped and the old screen cross-fades out over 200 ms (better-ui: reduced motion keeps an opacity cross-fade rather than an instant cut).
- **Live meeting room (Phase 10+):** video tiles are platform textures that may not capture cleanly into an image. Inside the meeting room the quick toggle is hidden; if the theme changes there (e.g. System mode), it uses a cross-fade instead of the circle.
- Accessibility: the toggle has a semantic label ("Dark mode, on/off"), a 44 px tap target, and the change is announced to screen readers.

### 2.7 Environment variables: always tell the product owner (product owner instruction, 2026-12-09)

Whenever work **adds, renames, removes or newly needs** an environment variable, build-time value or secret file, say so in the reply to the product owner, in the same turn. This covers API `.env` files, `apps/mobile/config/*.json` (`--dart-define`), CI/CD and server secrets, and key files (Firebase service account, Android keystore, APNs key). A note in a code comment or in `docs/STATUS.md` alone is not enough.

For each one, give specific instructions:

1. **Name** of the variable or file, and what it is for.
2. **Where it goes:** the exact file or dashboard, and which environments (local, test, CI, staging, production).
3. **How to get the value:** the command that generates it, or the step-by-step path in the provider's console.
4. **Format and an example** placeholder, never a real value.
5. **Required or optional**, the default, and what stops working without it.
6. **Secret or not**, and how to keep it out of git.

In the same change, update `apps/api/.env.example`, `apps/api/.env.test`, the CI workflow, `apps/mobile/config/*.json` and the environment validation (`apps/api/src/config/env.ts`) wherever they apply. Real secret values are never written into the repository or pasted into chat; the product owner enters them.

---

## 3. Architecture at a glance

```
Flutter app (Android/iOS) ──HTTPS REST──▶ Express API (modular monolith) ──▶ PostgreSQL (Neon, London)
        │                                     │      │                      ▲
        │                                     │      └─▶ Redis ◀── BullMQ worker ──▶ SMS / FCM
        │                                     └─▶ Cloudflare R2 (signed URLs: photos, DB backups)
        └──── [Phase 10+] LiveKit token (from API) ──▶ LiveKit ──signed webhooks──▶ API (attendance)
```

- The **app never talks to the database.** It only talks to the API over HTTPS. Database, R2 and provider credentials live only on the server.
- The **API decides everything**: account state, roles, enrollment, meeting access and (later) the LiveKit room, identity and grants. LiveKit only carries media.
- The **worker** is a separate process built from the same codebase. It handles notification delivery, reminders, cleanup, backups and (later) attendance reconciliation.
- **Transactional outbox:** any side effect is written as an `outbox_events` row in the same database transaction as the business change. After the commit, the API also enqueues it to BullMQ straight away (fast path). A low-frequency worker sweep catches anything missed. This keeps the database idle when nobody is using the app (see §3.3).

### 3.1 Repository layout (monorepo, pnpm workspaces)

```
/
├── apps/
│   ├── api/                  # Express + TS. Entrypoints: src/server.ts (API), src/worker.ts (worker)
│   │   ├── prisma/           # schema.prisma, migrations/, seed.ts
│   │   ├── src/
│   │   │   ├── config/       # env (Zod), app, database, redis
│   │   │   ├── modules/      # auth, users, roles, courses, groups, enrollments,
│   │   │   │                 # instructor-assignments, meetings, meeting-access,
│   │   │   │                 # attendance, devices, notifications, administration,
│   │   │   │                 # audit-logs, settings, files
│   │   │   ├── integrations/ # sms/, push-notifications/, storage/ (R2), livekit/ (Phase 9+)
│   │   │   ├── infrastructure/ # queue/, cache/, logger/, outbox/
│   │   │   ├── middleware/   # authenticate, authorize, rate-limit, error-handler, request-id
│   │   │   ├── jobs/         # worker job processors
│   │   │   └── shared/
│   │   └── tests/            # unit + integration (Vitest + Supertest, real Postgres/Redis)
│   ├── mobile/               # Flutter app (all three roles)
│   └── web/                  # (Phase 13, later)
├── packages/
│   └── api-contract/         # Generated OpenAPI 3.1 spec (source of truth for the Flutter client)
├── infra/
│   ├── docker/               # Dockerfiles; livekit.yaml added in Phase 9
│   └── deployment/           # docker-compose.prod.yml, Caddy config, backup scripts
├── docs/                     # existing docs + new ADRs
├── docker-compose.yml        # local dev: postgres, redis (+ livekit-server from Phase 9)
└── plan.md
```

Each backend module has its own `routes → controller → service → repository`, plus `schemas.ts` (Zod), `policy.ts` (authorization) and `*.test.ts`. Modules talk to each other only through service interfaces (ADR-001 guardrails).

### 3.2 Hosting and environments (proposed, ADR-009; free tiers for the first ~6 months)

| Need | Development | Staging / beta / first production | Free? |
|---|---|---|---|
| PostgreSQL | Docker on your PC | **Neon free plan, AWS London (`aws-eu-west-2`)**; a separate Neon project or branch for staging | ✅ |
| API + worker + Redis | Docker on your PC | **OVHcloud VPS-2, Germany** running Docker Compose (API, worker, Redis, Caddy for HTTPS); live classes on a VPS-3 (ADR-010) | ❌ £8.88 + £12.72 a month (changed 2026-12-16) |
| Files + DB backups | MinIO or local folder | **Cloudflare R2**, EU jurisdiction, private buckets | ✅ up to 10 GB |
| Push | Firebase dev project | Firebase (FCM → APNs) | ✅ |
| Errors / uptime | — | Sentry free plan + a free uptime monitor | ✅ |
| SMS OTP | Console adapter | UK-capable provider | ❌ per message, small volume |
| Video (Phase 9+) | `livekit-server --dev` in Docker | LiveKit Cloud Build plan for testing only | ⚠️ free for testing only |
| App stores | — | Apple Developer ($99/year), Google Play ($25 once) | ❌ |

Everything runs in Docker, so moving to a paid host later only means changing environment variables and running a database export/import. There is no lock-in. Plan limits change often; they are re-checked on sign-up day in Phase 8.

### 3.3 Design rules for staying inside the free tiers

Neon's free plan pauses an idle database and gives a fixed number of compute-hours per month. **If they run out, the database stops until the next month.** So:

1. **No constant database polling.** Reminders are BullMQ *delayed jobs* in Redis. The outbox sweep runs about every 15 minutes, not every few seconds.
2. **`/health` never touches the database.** The uptime monitor pings `/health`. `/ready` (which checks the database) is called rarely.
3. **Short-lived caching** of non-sensitive reads (CACHING_STRATEGY §2) where it removes repeated queries. Authorization decisions still read Postgres.
4. **Usage alerts:** a weekly worker job (plus the Neon console) alerts at about 70% of monthly compute. If usage trends high, move to Neon's usage-based paid plan.
5. **Own backups:** Neon's free restore window is only 6 hours, so a nightly `pg_dump` to R2 runs, with 30-day retention and a tested restore.
6. **Redis on the same VM** (persistent AOF, `noeviction`). Not a serverless Redis whose free command quota BullMQ would burn through.

### 3.4 Technology choices (pin exact versions in Phase 1 after checking current releases)

| Layer | Choice |
|---|---|
| Runtime | Node.js current LTS, TypeScript strict, pnpm |
| API | Express 5, Zod (input + env), `@asteasolutions/zod-to-openapi` → OpenAPI 3.1 + Swagger UI (dev/staging only), Pino with redaction, helmet, CORS allowlist |
| Data | PostgreSQL 16+, Prisma + migrations (pooled URL for the app, direct URL for migrations on Neon); raw SQL migrations for partial unique indexes |
| Async | Redis + BullMQ; outbox table with low-frequency sweep |
| Auth | JWT access token (contains `sessionId`) + opaque rotating refresh token stored hashed (HMAC-SHA256); session row checked on every request |
| Files | S3-compatible client → Cloudflare R2, pre-signed upload/download URLs |
| Push | Firebase Admin SDK (FCM → APNs) |
| Media (Phase 9+) | `livekit-server-sdk` (token, room service, webhook receiver) |
| Tests | Vitest + Supertest against disposable Postgres/Redis (Docker); k6 for load |
| Flutter | Riverpod, GoRouter (role guards), Dio (auth interceptor + refresh queue), Freezed + json_serializable, flutter_secure_storage, firebase_messaging, `intl` + `timezone` (Europe/London), `phone_numbers_parser`, `lucide_icons` (Design.md: one outline icon family); `livekit_client` added in Phase 9 |
| Flutter tests | unit (controllers/models), widget (screens/components), integration_test on emulators and real devices |
| CI | GitHub Actions: format, lint, typecheck, test, build (API); `flutter analyze`, `flutter test`, build APK (mobile) |

The Flutter API layer is hand-written as typed repositories with Freezed models that follow the generated OpenAPI spec. A CI step diffs the OpenAPI spec so breaking contract changes are caught.

**Feature flag `videoEnabled`:** served by the API from platform settings and off until Phase 10. While it's off, meeting screens show schedule, details and the join code but no "Enter class" button. No fake video screens are shipped.

---

## 4. Screen inventory (minimum, from the product owner)

Shared screens needed by every role: **Splash, Phone entry, OTP, Registration pending, Rejected/Suspended/Deactivated, "Already signed in on another device" (contact admin), Permission/device error states, Sign-out confirmation.**

### 4.1 Student
| # | Screen | Phase |
|---|---|---|
| S1 | Student dashboard (next class, my groups; "live now" banner from Phase 10) | 6 |
| S2 | My Meetings (upcoming / live / past) | 6 |
| S3 | Meeting Details | 6 |
| S4 | Join Meeting: join-code entry + eligibility check (Phase 6); pre-join camera/mic check (Phase 10) | 6 → 10 |
| S5 | Live Meeting Room (video, screen share, participants, chat) | 10 |
| S6 | Notifications | 7 |
| S7 | Attendance History | 11 |
| S8 | My Profile (photo optional) | 3 / 8 |
| S9 | Settings | 3 |

### 4.2 Instructor
| # | Screen | Phase |
|---|---|---|
| I1 | Instructor dashboard | 6 |
| I2 | Course Details (assigned course → groups → enrolled students) | 5 |
| I3 | Meeting Management (list/calendar of my meetings) | 6 |
| I4 | Create Instant Meeting | 6 |
| I5 | Schedule Meeting (create/edit/cancel) | 6 |
| I6 | Meeting Details (+ share join code) | 6 |
| I7 | Participant Management (in-room list) | 10 |
| I8 | View & moderate participants (mute, remove/ban, restrict publish, lock, end for all) | 11 |
| I9 | Attendance Management | 11 |
| I10 | View attendance records (per meeting, per student) | 11 |
| I11 | Notifications | 7 |
| — | My Profile / Settings (shared) | 3 |

### 4.3 Admin (all instructor screens plus the following)
| # | Screen | Phase |
|---|---|---|
| A1 | Admin dashboard (pending approvals, users, today's classes; live meetings from Phase 10) | 4 / 6 |
| A2 | User Management (list, search, filter by role/status) | 4 |
| A3 | Create User (student/instructor/admin) | 4 |
| A4 | Admin Profile | 3 |
| A5 | Platform Settings (attendance threshold, reminder timing, capacity default, `videoEnabled`) | 7 |
| A6 | Activity Logs (audit log viewer) | 4 |
| A7 | Notifications Management (announcements + delivery status) | 7 |
| A8 | Device & Session Management (view/revoke) | 4 |
| A9 | Attendance Management (platform-wide, corrections with reason) | 11 |
| A10 | Meeting Details (any meeting; rotate/revoke join code) | 6 |
| A11 | Meeting Management (all meetings) | 6 |
| A12 | Instructor Assignments | 5 |
| A13 | Course Management (courses, groups, enrollments) | 5 |
| A14 | Pending Accounts (approve/reject with reason) | 4 |
| A15 | User Details (status actions, roles, enrollments, sessions, instructor information) | 4 |
| A-shared | Meeting & platform notifications, My Profile, Instructor information, Settings, Account & preferences, Course Details, Meeting Management, Create Instant, Schedule, Meeting Details, Participant Management, Moderate participants | same phases as instructor |

**Role navigation:** one app with a role-based shell. A user with more than one role (for example admin + instructor) gets a role switcher in Profile. Hiding screens in the UI is never the security boundary; every action is re-checked by the API.

---

## 5. Phases

Each phase ends with a working, tested, demoable result. The backend work for a feature lands before its Flutter screens in the same phase, so every phase is end-to-end.

**Exit gate for every phase** (techspec §15): format + lint + typecheck pass, relevant automated tests pass, API and app build, acceptance criteria demonstrated, OpenAPI updated, known limitations written in `docs/STATUS.md`. **Phases with UI also need the design-skills pass from §2.4** (built with `ui-ux-pro-max` / `better-ui` / `impeccable`, then reviewed for accessibility and against Design.md §14).

```
PART A — Platform without video      PART B — Video and attendance        PART C — Later
P0 → P1 → P2 → P3 → P4 → P5 → P6 → P7 → P8 ──▶ P9 → P10 → P11 ──▶ P13 Website → P12
                                       (internal beta)                         (store release)
```

---

## PART A — Platform without video

### Phase 0 — Decisions and setup *(this document)*
- [x] Read all docs; resolve conflicts (§2).
- [x] UK client, video-later and free-tier decisions recorded (D7–D9).
- [ ] Product owner confirms **A2** (join codes) before Phase 6.
- [x] Write ADR-005 (single Flutter app for all roles), ADR-006 (auth token design), ADR-007 (join-code policy), ADR-008 (design system = Design.md, including the derived dark theme, §2.6), ADR-009 (hosting and free-tier rules, §3.2–3.3). *(Done 2026-12-08; ADR-006/007/009 are Proposed pending the open questions they list.)*
- [ ] Accounts needed later (none block Phase 1): Neon, Oracle Cloud, Cloudflare, Firebase, SMS provider (all Phase 7–8); Apple Developer + Google Play (Phase 8 for TestFlight / internal testing); LiveKit Cloud (Phase 9).

**Exit:** plan approved.

---

### Phase 1 — Foundation
**Backend**
- pnpm monorepo, TS config, ESLint + Prettier, `.editorconfig`, `.gitignore`, `.env.example` (names only).
- `docker-compose.yml`: PostgreSQL and Redis (AOF persistence, `noeviction`).
- Express app: Zod env validation (fail fast), request-id, Pino with redaction (phone, OTP, tokens, codes), helmet, CORS allowlist, body limits, central error handler with the API_DESIGN envelope (`{data, meta}` / `{error:{code,message,details,requestId}}`), 404 handler.
- `/health` (process only, no database) and `/ready` (DB + Redis, no internal detail leaked), per §3.3.
- OpenAPI registry + Swagger UI (disabled in production).
- Worker entrypoint with graceful shutdown; BullMQ connection; heartbeat log.
- Prisma initialized; Vitest + Supertest harness with a test database and per-test cleanup.
- GitHub Actions CI.

**Flutter**
- `flutter create` (Android + iOS), flavors `dev` / `staging` / `prod` with `--dart-define` API URLs (no secrets in the app).
- Folder structure by feature: `lib/core/{config,network,storage,router,theme,widgets,utils}`, `lib/features/<feature>/{data,domain,application,presentation}`.
- **Design system from Design.md** (built with the `design-system`, `ui-ux-pro-max` and `better-ui` skills, §2.4): color tokens, type scale (system font: SF on iOS, Roboto/Inter fallback on Android), spacing (4px base), radii, the single shadow, motion tokens, **light and dark themes** (dark palette proposed for sign-off, §2.6). **`ThemeController` + the circular-reveal theme transition (bottom-left → top-right) + `AppThemeToggle` component** with its sun ↔ moon animation and reduce-motion fallback. Components: `AppButton` (primary/secondary/tertiary/destructive with loading/disabled states), `AppCard`, `GroupedList` / `ListRow`, `AppTextField`, `StatusPill`, `AppSwitch`, `EmptyState`, `ErrorState` (+ retry), `LoadingState`, `AppBottomNav`, `ProfileHeader`, `ConfirmDialog` (destructive). Plus a widget gallery screen (dev flavor only) with the theme toggle, so every component is checked in both themes.
- Date/time utilities fixed to `Europe/London` (UK formats); UK English strings file.
- Dio client: base URL, request-id logging (no bodies), error mapping to typed `AppFailure`, connectivity / offline state.
- GoRouter skeleton with a redirect hook (filled in Phase 3).

**Exit:** `docker compose up` + `pnpm dev` serve `/health`; CI is green; the app runs on an Android emulator and iOS simulator showing the component gallery, and switching theme in the gallery plays the circular reveal from bottom-left to top-right smoothly (no dropped frames on a mid-range Android device in profile mode).

---

### Phase 2 — Database schema and core security (backend)
- **Prisma schema for all domains** (including the tables video needs later, so there are no disruptive migrations): `users`, `roles`, `user_roles`, `otp_challenges`, `sessions`, `devices`, `courses`, `groups`, `enrollments`, `instructor_assignments`, `meetings`, `meeting_access_codes`, `meeting_access`, `meeting_restrictions`, `attendance_sessions`, `attendance_events`, `attendance_summaries`, `notifications`, `notification_deliveries`, `push_tokens`, `files`, `audit_logs`, `security_events`, `outbox_events`, `platform_settings`.
- Constraints: unique `phone_e164`; partial unique index for one active session per user (`WHERE revoked_at IS NULL`); one active enrollment per student/group; one active assignment per instructor/group; `ends_at > starts_at`; unique `provider_event_id`; indexes from DATABASE_DESIGN §4.
- Enums: account status, role, meeting status, enrollment/assignment status, notification status, outbox status.
- Shared building blocks: `AppError` hierarchy + error codes catalogue; pagination helper (authorization filter before pagination); `withTransaction`; **audit log service** (actor, action, target, before/after where safe); **outbox writer** (+ post-commit enqueue); security-event writer.
- **Rate limiter:** Redis atomic counters (Lua), keyed by hashed identifiers; per-category configuration; fails closed for OTP, refresh and join; returns `429` + `Retry-After`.
- `authenticate` middleware: verify JWT → load session (must not be revoked or expired) → load user and roles → `req.auth`.
- `authorize` helpers: `requireActive`, `requireRole(...)`, and per-module resource policies. Deny by default. ADMIN passes every instructor-scope check (D5).
- Seed: roles; dev seed with realistic sample courses, groups and users (local/test only, UK-style data); `admin:create` CLI (A1).

**Exit:** migrations apply cleanly from empty; unit tests for policies, error envelope and rate limiter pass.

---

### Phase 3 — Authentication end-to-end (backend + Flutter)
**Backend**
- `POST /auth/otp/request`: normalize to E.164 (libphonenumber, UK default region), per-phone-hash and per-IP limits, resend cooldown, CSPRNG 6-digit code, HMAC hash + expiry + purpose, send via `SmsProvider`, **generic response** (doesn't reveal whether the account exists).
- `POST /auth/otp/verify`: attempt limit, atomic consume, no replay. Then:
  - no account → create `PENDING_APPROVAL` student (audit + outbox `registration.submitted`);
  - `PENDING_APPROVAL` → limited session (status-only scope);
  - `ACTIVE` → **atomic session creation**; if an active session exists → `409 ACTIVE_SESSION_EXISTS` (no silent replacement);
  - `REJECTED` / `SUSPENDED` / `DEACTIVATED` → stable denial code, no session.
- `POST /auth/session/refresh`: rotation, reuse detection (reuse → revoke session + security event); `POST /auth/logout`; `GET /auth/me`; `GET /auth/registration-status`.
- Device metadata recorded with the session (platform, model, app version — minimal).
- Suspension or deactivation revokes the active session immediately.
- `GET/PATCH /users/me` (name and allowed fields only).

**Flutter**
- Splash (restore session from secure storage → `/auth/me`), Phone entry (UK +44 default with a country picker, E.164), OTP (auto-fill where supported, resend countdown, attempts-left messaging), Registration pending, Rejected / Suspended / Deactivated, **Already signed in elsewhere → "Contact the school to sign out your other device"** (D4).
- Auth state with Riverpod; Dio interceptor with a **single-flight refresh** queue; on `401`/revocation → clear storage → back to login with a reason.
- GoRouter guards by auth state + account status + role → role shell (Student / Instructor / Admin bottom nav).
- My Profile (S8, A4), Settings (S9) including **Appearance (Light / Dark / System, §2.6)**, sign out, app version and help/contact info.
- Theme choice restored before the first frame on Splash (no wrong-theme flash).

**Tests (backend):** wrong, expired, reused and brute-forced OTP; per-phone/IP limits; pending user denied protected routes; suspended login; concurrent logins (only one session wins); refresh reuse detection; logout prevents reuse; UK and Bangladesh numbers normalize correctly.
**Tests (Flutter):** auth controller unit tests; widget tests for phone/OTP/state screens; `ThemeController` tests (persist, restore, System follows the OS, taps ignored mid-transition, reduce-motion skips the circle).

**Exit:** a new phone registers and lands on "pending"; a seeded admin logs in to the admin shell; a second device login shows the blocked screen.

---

### Phase 4 — Admin: accounts, sessions and audit (backend + Flutter)
**Backend**
- Registrations: `GET /admin/registrations`, `POST .../approve`, `POST .../reject` (reason); state-checked and idempotent; audit + outbox (`account.approved` / `account.rejected`).
- Users: list/search/filter (role, status), detail, create (student/instructor/admin → `ACTIVE`; phone verified on first OTP login), update, suspend, reactivate, deactivate, assign/remove roles (an admin cannot remove their own last admin role).
- Sessions/devices: list sessions per user and platform-wide; revoke (D4).
- Audit logs: paginated, filterable query (actor, action, target, date range).

**Flutter (admin shell)**
- A14 Pending Accounts, A2 User Management, A3 Create User, A15 User Details (status actions with destructive confirmations, roles, sessions), A8 Device & Session Management, A6 Activity Logs, A1 Admin dashboard (first version: pending count, user stats; quick theme toggle in the top bar, §2.6).

**Tests:** non-admin denied every admin route; approval of an already-approved account has no duplicate side effects; suspension revokes the session and the next request fails; audit rows are written for each action.

**Exit:** the full onboarding loop works in the app: student registers → admin approves → student signs in.

---

### Phase 5 — Courses, groups, enrollments, instructor assignments
**Backend**
- Courses CRUD (archive instead of delete), groups CRUD under a course, enrollments (add/remove students, history kept), instructor assignments (assign/unassign).
- Visibility: students see their enrolled groups; instructors see assigned groups and their students; admins see everything.
- `GET /users/me/groups` (student), `GET /instructor/groups` (instructor).
- Audit every change.

**Flutter**
- A13 Course Management (courses → groups → enrollments with a student picker), A12 Instructor Assignments, I2 Course Details (instructor and admin), the student's "My groups" section on the dashboard.

**Tests:** an instructor cannot read groups they aren't assigned to; a pending or suspended student cannot list courses; no duplicate active enrollment; removing an enrollment immediately removes access.

**Exit:** an admin builds a course with groups, enrols students and assigns an instructor; each role sees the correct view.

---

### Phase 6 — Meetings, scheduling and join codes (no video yet)
**Backend**
- Meeting model: title, description, group, host (instructor or admin), `starts_at`/`ends_at`, type (instant/scheduled), settings (capacity, mic/camera/screen-share policy for students), status.
- State machine `SCHEDULED → LIVE → ENDED`, `SCHEDULED → CANCELLED`, (`LIVE → ENDED` only). Illegal transitions → `422`. A safety job ends meetings left `LIVE` past their end time plus a grace period.
- `POST /meetings` (instructor for assigned groups, admin for any; instant meetings are created `LIVE`), `GET /meetings` (scoped list + filters), `GET /meetings/:id`, `PATCH`, `POST /:id/start`, `/cancel`, `/end`.
- **Join codes** (A2): high-entropy code generated in the same transaction as the meeting, hash stored, plaintext returned once; `POST /meetings/:id/join-codes` (rotate), `.../revoke`. Never logged.
- **`POST /meetings/:id/join` (eligibility only):** runs the full AUTHORIZATION §7 checks: session → `ACTIVE` → meeting joinable → code valid → enrollment/access → not restricted → capacity. Returns `eligible` + reason codes. Phase 10 adds token issuance on top, so all the access rules are built and tested now.
- Outbox events: `meeting.created`, `meeting.updated`, `meeting.cancelled` (consumed in Phase 7).
- **Time handling:** UTC in the API; validation and display in `Europe/London`; **tests across the March and October clock changes** (a class scheduled the week of a change keeps its correct local time).

**Flutter**
- Student: S1 dashboard, S2 My Meetings, S3 Meeting Details, S4 join-code entry + eligibility result (clear reasons when denied).
- Instructor/Admin: I1 dashboard, I3/A11 Meeting Management (list + simple calendar), I4 Create Instant Meeting, I5 Schedule Meeting (create/edit/cancel), I6/A10 Meeting Details with **share join code** (system share sheet) and admin rotate/revoke.
- Quick theme toggle in the top bar of S1 and I1 (§2.6).
- "Enter class" stays hidden while `videoEnabled` is off (§3.4).

**Tests:** instructor cannot create or edit outside their scope; students see only their groups' meetings; cancelled meeting is not joinable; every eligibility denial case (suspended, wrong code, code for another meeting, unenrolled, banned, capacity, revoked session); code plaintext never appears in logs or later responses; transition matrix; clock-change cases.

**Exit:** an instructor schedules a class and students of that group see it at the right UK time; an eligible student's code is accepted and an ineligible one is rejected with the right reason.

---

### Phase 7 — Notifications, announcements and platform settings
**Backend / worker**
- Outbox → BullMQ dispatch (post-commit fast path + 15-minute sweep, §3.3), with idempotency keys per job.
- FCM push (token register/unregister endpoint, per-device tokens, invalid-token cleanup), plus in-app notification records + delivery records.
- Jobs: registration approved/rejected, meeting created/rescheduled/cancelled, **reminders** (BullMQ delayed jobs keyed `meeting:user:type`, rescheduled or removed when a meeting changes), account suspended, announcements; cleanup jobs for expired OTPs, sessions and old outbox rows.
- `GET /notifications`, `POST /notifications/:id/read`, read-all.
- Admin announcements API (A10) + delivery status.
- `platform_settings` API: attendance threshold, reminder offsets, capacity default, `videoEnabled`; validated bounds; audited.
- No sensitive data or join codes in push payloads.

**Flutter**
- Firebase setup (Android + iOS/APNs), permission prompt, foreground/background handling, tap → deep link to the meeting.
- S6/I11 Notifications list, A7 Notifications Management, A5 Platform Settings, notification preferences in Settings.

**Exit:** a student gets a reminder before class and a push when it's cancelled; duplicate reminders don't happen.

---

### Phase 8 — Staging deployment and internal beta (no video)
The first real deployment. Testers in Bangladesh and the client in London use the app on real phones.

**Infrastructure (ADR-009, §3.2)**
- Neon project in **London**, with separate staging and production databases or branches. Prisma pooled + direct URLs. Migrations run as a release step.
- Oracle Always Free VM (London): Docker Compose with API, worker, Redis and Caddy (automatic HTTPS); non-root images, health checks, restart policies; firewall locked to 80/443 + SSH (key only).
- Cloudflare R2 buckets (EU): `files` (private) and `backups`.
- **Nightly `pg_dump` → R2** with 30-day retention, plus **one restore actually tested**.
- Sentry (API + Flutter, data scrubbed), uptime monitor on `/health`, Neon compute-usage alert (§3.3).
- GitHub Actions: build images → deploy to staging on merge; manual promote to production.
- Real SMS provider configured for UK numbers (test delivery to UK and Bangladesh numbers).

**Features**
- Profile photo upload (A13): pre-signed R2 upload, size/type validation, signed read URLs.
- **UK GDPR basics:** privacy notice screen and link, data retention settings applied by cleanup jobs, admin-side user data export and deactivation flow.
- App distribution: TestFlight (iOS) and Play internal testing (Android).

**Beta checklist:** register → approve → enrol → schedule → reminder push → join-code eligibility, on at least 2 Android and 2 iOS devices, from both the UK and Bangladesh.

**Exit:** the client approves the non-video platform; the free-tier usage dashboard shows comfortable headroom.

---

## PART B — Video and attendance (LiveKit)

### Phase 9 — LiveKit feasibility spike and video budget decision
- Add `livekit-server --dev` to `docker-compose.yml`; add `livekit_client` to Flutter and `livekit-server-sdk` to the API.
- Throwaway screen: connect, publish camera and mic, subscribe, **screen share on Android** (foreground service + MediaProjection) and **iOS** (Broadcast Upload Extension + App Group, following LiveKit's current Flutter docs).
- Check the receiving side: simulcast/adaptive stream and an instructor-focused layout with 10+ simulated participants (LiveKit CLI load test).
- Receive and verify a signed webhook.
- Write up the results: what works per platform, minimum OS versions, known limits → `docs/LIVEKIT_SPIKE.md`.
- **Video budget decision with the client:** one 150-student hour is about 9,000 participant-minutes, above the free plan's ~5,000 a month. Options: a LiveKit Cloud paid plan, or self-hosted LiveKit on a London server. Decide using measured bandwidth from the spike.

**Exit:** screen share works from a real Android phone and a real iPhone/iPad to another device, and the video hosting choice is approved. If iOS screen share fails, stop and decide with the owner before Phase 10.

---

### Phase 10 — Live meeting room
> **Status (2026-12-15):** built on LiveKit Cloud; API and app tests pass. The device matrix and
> the exit test are still to run, and iOS screen share waits for the Xcode broadcast extension.
> Details in docs/STATUS.md, "Phase 10".

**Backend**
- `POST /meetings/:id/join` extended: after the Phase 6 eligibility checks pass → **server-derived room name, identity (`user:<id>`) and grants** (students: subscribe + publish per meeting policy; host: admin grants) → short-lived token + LiveKit URL.
- Room creation/cleanup on start/end via RoomService; `end` disconnects everyone.
- Rate limit per user + meeting + IP.
- Turn on `videoEnabled`.

**Flutter (rebuilt properly from the spike)**
- S4 Join Meeting: **pre-join check** (camera preview, mic level, permission handling with recovery to OS settings).
- S5 Live Meeting Room: instructor/shared-screen-focused layout, active-speaker strip, paginated grid that subscribes only to visible tracks (adaptive stream + dynacast), mic/camera/flip/speaker controls, **screen share** (host; Android + iOS extension), participant list (I7, read-only here), **meeting-wide chat** (A9), connection-quality and reconnecting banners, theme changes inside the room use a cross-fade instead of the circular reveal (§2.6), a clear failure state (never report joined when not connected), leave confirmation, background/foreground and audio-interruption handling, Android foreground service + iOS background audio.
- "Live now" banners on the dashboards; re-call the join endpoint on token expiry or reconnect.

**Tests:** students never get host grants; a revoked session gets no token; real-device matrix of 2+ Android and 2+ iOS devices on poor networks, including from Bangladesh to a London room.

**Exit:** a real class runs: an instructor shares slides from a tablet, 10+ students join from phones, and chat works.

---

### Phase 11 — Moderation and attendance
> **Status:** code complete 2026-12-15, checked against a real local LiveKit server. Real phones and the client's
> minimum percentage are outstanding ([STATUS.md](docs/STATUS.md)).

**Backend**
- Moderation (host/admin only, audited): mute track, restrict publish (update participant permissions), **remove**, **remove + ban** (`meeting_restrictions`, enforced at join), lock meeting (no new joins), end for all.
- `POST /webhooks/livekit`: signature verification via the SDK, freshness check, raw-body handling, dedupe by event ID, transactional interval open/close, out-of-order safety, security event on a bad signature.
- Attendance calculation (ATTENDANCE_SYSTEM §5): clip to window, merge overlaps, `P = A/D × 100`, `Present ⇔ P ≥ T`; "pending" while `T` is unset (A4). Summaries recalculated on meeting end.
- Reconciliation job: on meeting end, close stale intervals using LiveKit room/participant state; flag uncertain records instead of inventing time.
- `GET /meetings/:id/attendance` (host/admin), `GET /users/me/attendance`, admin correction with mandatory reason + before/after audit.
- **P1, only if approved (A11):** waiting room (admit/deny), raise hand and reactions.

**Flutter**
- I8 moderation actions in the participant sheet (clearly marked destructive actions), lock / end-for-all, the student's "you were muted / removed" states.
- S7 Attendance History; I9/I10 Attendance Management and records (per meeting and per student); A9 admin attendance with correction flow.

**Tests:** every ATTENDANCE_SYSTEM §9 case (reconnects, duplicates, out-of-order, crash without leave, exactly-at/below threshold, removal, meeting ends while connected); invalid webhook signature; banned user cannot rejoin; a non-host cannot moderate.

**Exit:** attendance for a real test class matches observed reality, including a forced reconnect.

---

### Phase 12 — Hardening and store release
> **Status (2026-12-15):** everything that needs no outside account, phone or person is done; see
> [STATUS.md](docs/STATUS.md). Done before Phase 13 at the product owner's request, so the final
> tests and the store builds are repeated after it.
- **Security:** run every SECURITY.md §7 scenario as automated tests; dependency audit; secrets review; check log redaction; CORS/headers; webhook replay.
- **Load:** k6 for login, list and join-token APIs; LiveKit load test against the agreed profile (e.g. 1 host video + screen share, N student mics, 150 subscribers, X concurrent rooms). Results written up for owner sign-off (PRD §12.6). Re-check free-tier headroom and move any service to a paid plan if the numbers require it.
- **Accessibility/UX:** Design.md §14 checklist on every screen **in both light and dark mode** (WCAG AA contrast in each); dynamic type; 44px targets; TalkBack/VoiceOver labels; states never shown by color alone.
- **Operations:** production environment (London), migrations as a release step, restore drill repeated, runbooks (lost device revocation, incident, key rotation, moving off a free tier).
- **UK GDPR completion:** final privacy policy, retention periods agreed with the client, data processing agreements signed with each provider.
- **Store release:** app icons/splash, permission usage strings (camera, mic, notifications, screen capture), App Store privacy labels + Play data safety form, Android foreground-service declaration, iOS background modes + broadcast extension review notes, UK store listings.

**Exit:** owner sign-off on the tested capacity profile; apps published; production deploy runbook rehearsed.

---

## PART C — Later

### Phase 13 — Join-a-class website, class links and code-only joining
> **Status:** code complete 2026-12-16. Left: a domain, the Android fingerprint, an Apple account, and real phones ([STATUS.md](docs/STATUS.md)).
> Decisions: [ADR-011](docs/decisions/ADR-011-join-website-and-links.md), with changes to ADR-002, ADR-006 and ADR-007.

For people without the app, like Zoom's "join from your browser". The instructor shares one message with a **link** and a **code**. The link opens the app if it is installed, otherwise the website. The code works in both. Only approved accounts in the class's group get in.

**Product owner decisions (2026-12-15)**
- One signed-in device at a time stays, across app and website.
- Students, instructors and admins can join on the website.
- A new number can ask for approval there (name → "Waiting for approval").
- The class's hosts can see and share the link and code again at any time.

Because of the one-device rule, hosts can also **start and end** a class on the website (they can't be signed in to the app at the same time), and a website closed for 30 minutes no longer blocks signing in on the app.

**Part A: API**
- `MeetingAccessCode`: nullable `lookupHash` (unique among active codes) and `codeCipher` (AES-256-GCM bound to the class id). Keys derived from `JOIN_CODE_HASH_SECRET` with separate labels; no new secret.
- `POST /meetings/join-by-code`: finds the class, then the existing `checkJoin()`. Unknown code: one generic answer, limits on wrong guesses per person and per network, and the security event.
- `GET /meetings/:id/join-code`: code and link for people who manage the class. Create and rotate also return `link`. Older classes offer "Make a new code".
- `/auth/web/verify`, `/refresh`, `/logout`: refresh token in an `HttpOnly; Secure; SameSite=Strict` cookie, access token in page memory, exact `Origin` plus a custom header. 14-day sessions, not rotated (two tabs would look like token theft). App and website tokens are refused on each other's routes.
- 30-minute website takeover in sign-in. `ACTIVE_SESSION_EXISTS` says whether the other sign-in is the app or the website.

**Part B: Flutter**
- "Join with a code" on Home and Classes; "Share link and code" always available to hosts.
- `/join/:code` links, held through sign-in and then opened once. Android App Links; iOS Universal Links.

**Part C: Website (`apps/web`)**
- Next.js and TypeScript as static files, types from `packages/api-contract/openapi.json`, `livekit-client`.
- Pages: code, sign in, ask for approval, pre-join check, class room, and end and problem pages. Nothing else.
- Same room rules, chat format and waiting check as the app. Hosts can share their screen from a computer (phone browsers don't support it).
- Musa Platinum UI (Design.md §16) in both themes, built with the §2.4 skills; phone and laptop layouts; keyboard and screen-reader support.

**Part D: Hosting**
- Served by the existing Caddy server at `join.<domain>`, which also passes the needed API paths, so cookies stay on one address. Not Vercel: its free plan is for personal, non-commercial use.
- Strict security headers, codes removed from logs, `assetlinks.json` and `apple-app-site-association`, a CI job and a deploy step.
- New settings, not secret: `WEB_BASE_URL`, `WEB_DOMAIN` (§2.7: give setup steps when they are added).

**Needs from the product owner:** a domain; the Android signing fingerprint; an Apple Developer account for links to open the iPhone app (until then they open the website).

**Tests:** codes (right, wrong, rotated, ended); pending, suspended, banned and not-in-group people refused with a valid link; guessing limits; who can see a code; cookie flags, wrong origin and logout; app and website blocking with takeover at 29 and 31 minutes; two tabs refreshing together; app links when signed out, pending, signed in and starting cold; Playwright on every website page with a fake camera; accessibility. Then a real two-person class: Android emulator as instructor, Chrome as student.

**Exit:** an instructor shares one WhatsApp message; a student with the app lands in the class in the app, an approved student without it joins in the browser, and an unapproved person with the same link is refused.

**Not included:** creating or editing classes, class lists, attendance, notifications and profiles on the website for students and instructors; guests without an account; recording; a marketing site. Admin tools were added later, in Phase 14.

### Phase 14 — Admin on the website, and staff on two devices

> Product owner decision, 2026-12-21: [ADR-002](docs/decisions/ADR-002-session-management.md) and [ADR-011](docs/decisions/ADR-011-join-website-and-links.md) amendments.

- **App:** admins get a Classes tab. Their bottom bar is Home, Classes, People, Profile.
- **Website, admins only (`/admin`):** everything an admin can do in the app: registrations, people, instructors, groups, classes, attendance, announcements, devices, settings and the activity log. Admins can enter a class from its page without a code. The sign-in has its own page, with a picture on one side.
- **Website, students and instructors:** joining and running a class only, as before. The API enforces it with an allow list, whatever the page shows.
- **Signed in on both:** instructors and admins can use one phone **and** one browser together. A second phone or a second browser is refused. Someone who is both student and instructor follows the instructor rule.
- **Students:** no change. One place at a time; the second sign-in is refused.
- If staff open the same live class in both places, the newest one takes over.

**Exit:** an admin approves a student, schedules a class and corrects attendance from a computer while signed in on the phone; a student and an instructor who open `/admin` are sent to the join page, and the API answers 403.

---

## 6. Phase dependency map

```
P0 ─▶ P1 ─▶ P2 ─▶ P3 ─▶ P4 ─▶ P5 ─▶ P6 ─▶ P7 ─▶ P8 (beta, no video)
                                                   │
                                                   ▼
                              P9 (LiveKit spike + video budget) ─▶ P10 ─▶ P11 ─▶ P13 (web) ─▶ P12
```

- P13 is built before P12 (product owner plan, 2026-12-15): the app's links and the website must be in final testing and the store release.
- P9 needs P6 (join eligibility already built) and should start after P8's beta feedback.
- P10 must not start until P9 confirms screen sharing on real iOS and Android devices and the client approves the video budget.

## 7. Testing strategy (summary)

| Level | Backend | Flutter |
|---|---|---|
| Unit | policies, state machines, time-zone/clock-change logic, attendance math, OTP/refresh logic | controllers/notifiers (incl. `ThemeController`), models, UK date formatters |
| Visual | — | golden tests for key screens and every gallery component **in both light and dark themes** |
| Integration | Supertest against real Postgres + Redis; webhook fixtures signed with test keys | repository tests against a mocked Dio adapter |
| Security | AUTHORIZATION §8 + SECURITY §7 lists as named tests | route-guard tests |
| E2E | — | `integration_test` flows: register → approve → enrol → schedule → eligibility; later instructor host → student join |
| Real device | beta in Phase 8 (UK + Bangladesh) | Android + iOS matrix; media, screen share, background, reconnect from Phase 9 |
| Load | k6 + LiveKit load test | — |

## 8. Risks to watch

| Risk | Mitigation in this plan |
|---|---|
| Free-tier database pauses or runs out of compute → app down | §3.3 rules: no constant polling, `/health` without DB, usage alert at 70%, clear switch to paid plan |
| Free VM capacity or account issues at Oracle | Everything is Docker, so the same compose file runs on any VM or container host; documented in the runbook |
| Video cost for 150-student classes | Decided with the client in Phase 9 using measured numbers, before the room is built |
| iOS screen sharing from the app is complex (broadcast extension) | Phase 9 spike on real devices before building the room |
| One-session rule locks users out | Admin revocation screen (A8) + clear blocked-state copy + runbook |
| UK clock changes break class times or reminders | UTC storage + Europe/London conversion + dedicated tests (Phase 6) |
| UK GDPR obligations | §2.5; basics in Phase 8, completion in Phase 12 |
| SMS cost and delivery | UK-capable provider; long sessions keep SMS volume low; delivery tested in Phase 8 |
| Attendance threshold may change | Configurable; 10% by default (client, 2026-12-16) |
| Scope creep (waiting room, reactions, recording) | Explicitly gated in A11/A12 |
| Dark mode doubles the visual QA and a screen looks wrong in one theme | Colours only through theme tokens (no hard-coded hex); golden tests in both themes; gallery toggle from Phase 1 |
| Circular reveal stutters on low-end Android (screen capture + clip each frame) | Built and profiled in Phase 1; capture at device pixel ratio once per switch; reduce-motion fallback; cross-fade in the meeting room |

## 9. Open questions

| # | Question | Needed by |
|---|---|---|
| 1 | **A2 — Join codes:** one reusable code per meeting, valid until the meeting ends, with the meeting's instructor also allowed to rotate it? | Phase 6 |
| 2 | **SMS provider** and budget for UK OTP | Phase 8 |
| 3 | **Data retention** periods for attendance, audit logs, sessions (UK GDPR) | Phase 8 |
| 4 | **Video budget:** LiveKit Cloud paid plan or self-hosted, and the capacity profile (how many students on camera/mic at once, how many classes at the same time) | Phase 9 |
| 5 | **A4 — Attendance:** ~~minimum percentage `T`~~ (10%, 2026-12-16); denominator (actual vs scheduled duration); reconnect grace period | Phase 11 |
| 6 | **Waiting room, raise hand, reactions:** in Release 1 or later? | Phase 11 |
| 7 | **Minimum OS versions** (Android API level, iOS version) | Phase 9 (informed by the spike) |
| 8 | **Dark palette sign-off:** approve the dark token values derived from Design.md (§2.6) | Phase 3 |
