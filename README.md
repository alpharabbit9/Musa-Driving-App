# Musa Driving Theory Training Center

Monorepo for the Musa Driving Theory app: one Flutter app for students, instructors and admins,
backed by an Express API and a background worker. The delivery plan is in [plan.md](plan.md);
current progress and known limitations are in [docs/STATUS.md](docs/STATUS.md).

```
apps/api        Express 5 API + BullMQ worker (TypeScript, Prisma, PostgreSQL, Redis)
apps/mobile     Flutter app (Android + iOS)
apps/web        Join-a-class website (Next.js, exported as static files)
packages/api-contract   Generated OpenAPI document (do not edit by hand)
infra/          Local Docker setup
assets/logo.png Client logo (source for app icon, splash and in-app logo)
docs/           Product and technical specs
```

## Prerequisites

- Node.js 24 (see `.nvmrc`) and pnpm 12 (`npm install -g pnpm`)
- Docker Desktop (local PostgreSQL 17 and Redis 8)
- Flutter 3.47 (stable) with Android Studio and/or Xcode
- Python 3 with Pillow, only to regenerate brand assets

## Backend

```powershell
pnpm install
pnpm db:up
```

`db:up` starts PostgreSQL on **localhost:5433** (not 5432, so it never clashes with a
PostgreSQL already installed on the machine) and Redis on 6379.

```powershell
Copy-Item apps/api/.env.example apps/api/.env
```

```powershell
pnpm dev
```

```powershell
pnpm dev:worker
```

- API: http://localhost:3000 · liveness `GET /health` · readiness `GET /ready`
- API docs (dev only): http://localhost:3000/api/docs

Checks (the same ones CI runs):

```powershell
pnpm format:check; pnpm lint; pnpm typecheck; pnpm test; pnpm test:integration
```

`pnpm openapi` regenerates `packages/api-contract/openapi.json`; CI fails if it is out of date.

## Join website

For joining a class from a browser, with the API running (`WEB_BASE_URL=http://localhost:3100` in `apps/api/.env`):

```powershell
pnpm dev:web
```

Open http://localhost:3100, or a class link from the app. Structure, tests and the built version:
[apps/web/README.md](apps/web/README.md).

## Mobile app

Run from `apps/mobile`, with the API running:

```powershell
flutter run --dart-define-from-file=config/dev.json
```

For push notifications, also add `--dart-define-from-file=config/dev.keys.json` (git-ignored; see
[apps/mobile/README.md](apps/mobile/README.md#push-notifications)).

In dev builds the Android emulator reaches the API at `10.0.2.2:3000` and the iOS simulator at
`localhost:3000`. On a physical phone, set `API_BASE_URL` in `config/dev.json` to your
computer's LAN address (for example `http://192.168.1.20:3000`).

The start screen shows whether the app can reach the API. Dev builds also have a
**Component gallery** button with every design-system component.

```powershell
dart format --output=none --set-exit-if-changed lib test; flutter analyze; flutter test
```

### Brand assets

The app icon, splash screen and in-app logo are generated from `assets/logo.png`. After
replacing the logo, run from `apps/mobile`:

```powershell
python tool/make_brand_assets.py ../../assets/logo.png assets/branding; dart run flutter_launcher_icons; dart run flutter_native_splash:create
```

## Time zone

All times are stored and sent as UTC and shown in **UK time (Europe/London)**, whatever the
phone's own time zone, so testers in Bangladesh see the same class times as students in London.
