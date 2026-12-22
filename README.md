# Musa Driving Theory Training Center

![Three screens of the app: the check before joining a class, a student's home page and a class's attendance](docs/readme/banner.webp)

The app that runs a UK driving school's online theory classes. Students join live video classes from
their phone or a browser, instructors schedule and teach them, and the school manages people, groups and
attendance, all in one place.

![Flutter](https://img.shields.io/badge/Flutter-3.47-141418)
![Node.js](https://img.shields.io/badge/Node.js-24-141418)
![TypeScript](https://img.shields.io/badge/TypeScript-6-141418)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-141418)
![LiveKit](https://img.shields.io/badge/Video-LiveKit-141418)

**Contents:** [How it works](#how-it-works) · [Features](#features) · [Join website](#join-website) ·
[Light and dark](#light-and-dark) · [Built with](#built-with) · [Run it locally](#run-it-locally) ·
[Project status](#project-status) · [Documentation](#documentation)

## How it works

1. **Sign up.** A student enters their mobile number, confirms it with a texted code and gives their name.
2. **Get approved.** The school reviews each registration and puts the student in a group.
3. **Join the class.** The instructor shares a link and a code, such as `ABCD-EFGH`. Either one opens the class, in
   the app or on the website.
4. **Learn live.** Video, sound, screen sharing and chat, with controls for the instructor.
5. **Attendance is recorded.** It comes from the time each student actually spent in the class.

A link or code is never enough by itself. The server checks the person's account, group and class every time they join.

## Features

There is one app for everyone. What you see depends on your role.

### Students

<p align="center">
  <img src="docs/readme/student-home.webp" width="24%" alt="Student home page with the next class, upcoming classes and groups">
  <img src="docs/readme/student-class.webp" width="24%" alt="A class with its date, time, instructor and the Enter join code button">
  <img src="docs/readme/student-class-room.webp" width="24%" alt="Camera and microphone check before entering a class">
  <img src="docs/readme/student-attendance.webp" width="24%" alt="A student's own attendance history">
</p>

- See the next class and everything coming up, always in UK time
- Join from the class page, with a code, or from a shared link
- Check the camera and microphone before going in
- Get reminders and news of changed or cancelled classes
- Follow their own attendance

### Instructors

<p align="center">
  <img src="docs/readme/instructor-home.webp" width="24%" alt="Instructor home page with the next class and shortcuts">
  <img src="docs/readme/instructor-schedule.webp" width="24%" alt="Form for scheduling a class">
  <img src="docs/readme/instructor-class.webp" width="24%" alt="A class with Start class and options to share its link and code">
  <img src="docs/readme/instructor-attendance.webp" width="24%" alt="Attendance for one class, with each student marked present, absent or to check">
</p>

- Schedule a class for a group, or start one straight away
- Share the link and code in one message
- Share a screen, and mute, block or remove a student during class
- Lock the class, or end it for everyone
- See who came, when they joined and how long they stayed

### Admins

<p align="center">
  <img src="docs/readme/admin-home.webp" width="24%" alt="Admin home page with registrations to review and counts of people">
  <img src="docs/readme/admin-people.webp" width="24%" alt="List of people with search and filters">
  <img src="docs/readme/admin-group.webp" width="24%" alt="A group with its instructor and students">
  <img src="docs/readme/admin-announcements.webp" width="24%" alt="Announcements with delivery figures">
</p>

- Approve or reject registrations, and suspend or restore accounts
- Manage groups, students and instructors
- Send announcements and see how many people read them
- Correct attendance, with a reason kept on record
- Sign out a lost phone, read the activity log and change the school's settings

## Join website

Anyone who can't use the app can join from a browser. The website is only for joining classes: enter the code, sign in,
check the camera and go in. It follows the same rules as the app.

<p align="center">
  <img src="docs/readme/website-join.webp" width="49%" alt="Website page for entering a join code">
  <img src="docs/readme/website-camera-check.webp" width="49%" alt="Website page for checking the camera and microphone before a class">
</p>

## Light and dark

The app follows the phone's setting, or the person can choose. The class room is always dark.

<p align="center">
  <img src="docs/readme/dark-student-home.webp" width="24%" alt="Student home page in dark mode">
  <img src="docs/readme/dark-instructor-class.webp" width="24%" alt="Instructor's class page in dark mode">
  <img src="docs/readme/dark-class-attendance.webp" width="24%" alt="Class attendance in dark mode">
  <img src="docs/readme/dark-admin-home.webp" width="24%" alt="Admin home page in dark mode">
</p>

<sub>All screenshots use sample people and phone numbers reserved for fiction.</sub>

## Built with

| Part       | Folder                  | Technology                                       |
| ---------- | ----------------------- | ------------------------------------------------ |
| Mobile app | `apps/mobile`           | Flutter, Riverpod, GoRouter (Android and iOS)    |
| API        | `apps/api`              | Express 5, TypeScript, Prisma, Zod               |
| Worker     | `apps/api`              | BullMQ: notifications, reminders and cleanup     |
| Website    | `apps/web`              | Next.js, exported as static files                |
| Contract   | `packages/api-contract` | OpenAPI document, generated from the API's code  |
| Servers    | `infra`                 | Docker Compose and Caddy, deployed by GitHub     |
| Data       |                         | PostgreSQL, Redis, S3-compatible file storage    |
| Services   |                         | LiveKit (video), Twilio (texts), Firebase (push) |

```mermaid
flowchart LR
  APP[Flutter app] -->|HTTPS| API[Express API]
  WEB[Join website] -->|HTTPS| API
  APP <-->|video, sound, chat| LK[LiveKit]
  WEB <-->|video, sound, chat| LK
  API -->|rooms and tickets| LK
  LK -->|joins and leaves| API
  API --> DB[(PostgreSQL)]
  API --> REDIS[(Redis)]
  REDIS --> WORKER[Worker]
  WORKER --> DB
  WORKER --> PUSH[Firebase push]
  API --> SMS[Twilio texts]
```

LiveKit only carries the video and sound. The API decides who may join, and works out attendance from LiveKit's signed
messages. More in [System architecture](docs/SYSTEM_ARCHITECTURE.md).

## Run it locally

You need:

- Node.js 24 (see `.nvmrc`) and pnpm 12 (`npm install -g pnpm`)
- Docker Desktop, for PostgreSQL, Redis, file storage and LiveKit
- Flutter 3.47 (stable) with Android Studio and/or Xcode

### API and worker

```powershell
pnpm install
```

```powershell
pnpm db:up
```

```powershell
Copy-Item apps/api/.env.example apps/api/.env
```

```powershell
pnpm db:migrate
```

```powershell
pnpm db:seed
```

```powershell
pnpm dev
```

In a second terminal:

```powershell
pnpm dev:worker
```

- API: http://localhost:3000 · liveness `GET /health` · readiness `GET /ready`
- API docs (development only): http://localhost:3000/api/docs
- PostgreSQL is on **localhost:5433**, not 5432, so it doesn't clash with one already installed.

`db:seed` adds sample people. Sign in as the admin with `07700 900001`, an instructor with `07700 900011` or a student
with `07700 900101`. No text is sent in development: choose _Fill code from dev mailbox_ in the app, or open
http://localhost:3000/api/v1/dev/sms.

### Mobile app

From `apps/mobile`, with the API running:

```powershell
flutter run --dart-define-from-file=config/dev.json
```

The Android emulator reaches the API at `10.0.2.2:3000` and the iOS simulator at `localhost:3000`. On a physical phone,
set `API_BASE_URL` in `config/dev.json` to your computer's LAN address, for example `http://192.168.1.20:3000`.

Push notifications, class links and release builds: [apps/mobile/README.md](apps/mobile/README.md).

### Website

With the API running and `WEB_BASE_URL=http://localhost:3100` in `apps/api/.env`:

```powershell
pnpm dev:web
```

Open http://localhost:3100. More in [apps/web/README.md](apps/web/README.md).

### Live classes (optional)

Start the local LiveKit server:

```powershell
docker compose up -d livekit
```

Then set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in `apps/api/.env` (the local values are in
`.env.example`), restart the API, and turn on video as an admin in _Platform settings_. For a real phone, see
[the LiveKit notes](docs/LIVEKIT_SPIKE.md).

### Checks

CI runs these on every change. For the API and website:

```powershell
pnpm format:check; pnpm lint; pnpm typecheck; pnpm test; pnpm test:integration
```

For the app, from `apps/mobile`:

```powershell
dart format --output=none --set-exit-if-changed lib test; flutter analyze; flutter test
```

`pnpm openapi` regenerates `packages/api-contract/openapi.json`. CI fails if it is out of date.

### Brand assets

The app icon, splash screen and in-app logo are generated from `assets/logo.png`. After replacing the logo, run this from
`apps/mobile` (it needs Python 3 with Pillow):

```powershell
python tool/make_brand_assets.py ../../assets/logo.png assets/branding; dart run flutter_launcher_icons; dart run flutter_native_splash:create
```

## Good to know

- **Time:** everything is stored in UTC and shown in UK time (Europe/London), whatever the phone's own time zone.
- **Signing in:** students can be signed in on one device. Instructors and admins can use the app and the website
  together, one of each. An admin can sign out a lost one.
- **Admin on a computer:** admins have the same controls on the website, at `/admin`. Students and instructors use the
  website only for classes.
- **Attendance:** a student counts as present after 10% of the class's live time. Admins can change this.
- **Privacy:** sign-in codes, join codes and tokens stay out of the logs. Students can delete their own account in the
  app. See [Security](docs/SECURITY.md) and [UK GDPR](docs/UK_GDPR.md).

## Project status

The app, API and website are built, but **not yet released**. Still to do:

- Set up and test the production servers
- Test on real phones, iPhones above all; screen sharing from a phone is Android only for now
- Prove video at full class size: the API handled 150 people in tests, but video for 150 has not been proven
- Open the store accounts and publish the app

Details and known limitations are in [docs/STATUS.md](docs/STATUS.md), and the delivery plan is in [plan.md](plan.md).

## Documentation

| Topic                | Where                                                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture         | [System](docs/SYSTEM_ARCHITECTURE.md) · [Database](docs/DATABASE_DESIGN.md) · [API](docs/API_DESIGN.md) · [Decisions](docs/decisions/) |
| Accounts and access  | [Authentication](docs/AUTHENTICATION.md) · [Authorization](docs/AUTHORIZATION.md) · [Security](docs/SECURITY.md)                       |
| Classes              | [Attendance](docs/ATTENDANCE_SYSTEM.md) · [Capacity tests](docs/CAPACITY.md)                                                           |
| Setup and deployment | [Accounts to open](docs/SETUP_GUIDE.md) · [Environment variables](docs/ENVIRONMENT.md) · [Deployment](docs/DEPLOYMENT_RUNBOOK.md)      |
| Running it           | [Runbooks](docs/RUNBOOKS.md) · [Beta checklist](docs/BETA_CHECKLIST.md) · [Store release](docs/STORE_RELEASE.md)                       |
