# Environment variables and secret files

Every setting the API, worker, server and app read, where it goes and how to get it
(plan.md §2.7). Real values never go into git or chat: the files that hold them are
git-ignored (`apps/api/.env`, `/opt/musa/.env` on the servers, `apps/mobile/android/key.properties`),
or they live in GitHub environment secrets.

The API checks everything at startup (`apps/api/src/config/env.ts`) and refuses to start with a
message that names the variable but never prints its value.

## Where things go

| File or place | Used by | In git? |
| --- | --- | --- |
| `apps/api/.env` | Local API, worker and CLIs | No. Copy from `apps/api/.env.example`. |
| `apps/api/.env.test` | Tests (local and CI) | Yes. Test-only values. |
| `.github/workflows/ci.yml` `env:` | CI tests | Yes. Test-only values. |
| `/opt/musa/.env` on each VM | Deployed API, worker, migrations | No. Template: `infra/deployment/env.example`. `chmod 600`. |
| GitHub → Settings → Environments → `staging` / `production` → Secrets | Deploy workflow | No. |
| `apps/mobile/config/{dev,staging,prod}.json` | App build (`--dart-define-from-file`) | Yes. Nothing in them is a secret. |
| `apps/mobile/config/{dev,staging,prod}.keys.json` | App build: the Google API keys for push | No (git-ignored). Copy from `keys.example.json`. |
| `apps/mobile/android/key.properties` + the `.jks` file | Android release signing | No (git-ignored). |

"Staging" and "production" below mean `/opt/musa/.env` on that environment's VM.

---

## 1. API and worker (`apps/api/.env` locally, `/opt/musa/.env` on servers)

Variables that existed before Phase 8 (`NODE_ENV`, `PORT`, `DATABASE_URL`, `DIRECT_URL`,
`REDIS_URL`, the five `*_SECRET`s, token and OTP lifetimes, `CORS_ALLOWED_ORIGINS`,
`TRUST_PROXY_HOPS`, `APP_TIMEZONE` and so on) are described in `apps/api/.env.example`. The
ones that matter on a server are repeated in §1.1.

### 1.1 Core values on a server

| Name | Purpose and how to get it | Format | Required |
| --- | --- | --- | --- |
| `WEB_BASE_URL` (**new in Phase 13**) | The join website's address. Class links start with it, and website sign-in works only from it. Not secret. Locally: `http://localhost:3100`. | `https://join.example.co.uk`, no `/` at the end | No. Empty: codes work, but there are no links and no website sign-in |
| `DATABASE_URL` | Neon **pooled** connection string. Neon console → project → Dashboard → Connect → branch `staging` or `main`, the app role, "Connection pooling" **on**. Secret. | `postgresql://<user>:<password>@<endpoint>-pooler.eu-west-2.aws.neon.tech/musa?sslmode=require&channel_binding=require` | Yes. The API won't start. |
| `DIRECT_URL` | Same, with pooling **off**. Used for migrations and backups (pg_dump can't use the pooler). Secret. | Same, without `-pooler` | Yes on servers. Without it migrations and backups fall back to `DATABASE_URL` and fail through the pooler. |
| `ACCESS_TOKEN_SECRET`, `IDENTIFIER_HASH_SECRET`, `REFRESH_TOKEN_HASH_SECRET`, `OTP_HASH_SECRET`, `JOIN_CODE_HASH_SECRET` | Signing and hashing keys. Make each with `openssl rand -hex 32`. Different in every environment. Secret. Changing one signs everybody out (or invalidates join codes). | 64 hex characters | Yes. Placeholder-looking values are refused in production. |
| `ANDROID_MIN_BUILD`, `IOS_MIN_BUILD` (**new, update screen**) | The oldest app build that may still be used: the number after `+` in `pubspec.yaml`. Older apps show only "Update the app". When to raise it: [RUNBOOKS.md §7](RUNBOOKS.md#7-making-everyone-update-the-app). Not secret. | `1`, `2`, `3` … | No. Default `1`: every build works |
| `ANDROID_UPDATE_URL`, `IOS_UPDATE_URL` (**new, update screen**) | The app's store pages, opened by that screen's button. Copy each address once the app is in the store. Not secret. | `https://play.google.com/store/apps/details?id=com.musadrivingtheory.musa_theory`, `https://apps.apple.com/app/id<number>` | No. Empty: the screen says to contact the school |
| `REDIS_URL`, `NODE_ENV`, `TRUST_PROXY_HOPS` | Set by `infra/deployment/docker-compose.yml` (`redis://redis:6379`, `production`, `1`). Don't put them in `.env`. | — | Set for you. |

### 1.2 Added in Phase 8

#### `DEPLOY_ENV`
1. **Purpose:** which deployment this is. Tags Sentry errors and names the backup folder.
2. **Where:** `apps/api/.env` (`development`), `.env.test` and CI (`test`), staging VM (`staging`), production VM (`production`).
3. **Value:** pick from the list.
4. **Format:** `development` | `test` | `staging` | `production`.
5. **Required** when `NODE_ENV=production` (must be `staging` or `production`). Default `development`. Without it a server refuses to start.
6. **Not a secret.**

#### `SMS_PROVIDER`
1. **Purpose:** where sign-in codes go: `twilio` (real texts), `dev_mailbox` (readable at `GET /api/v1/dev/sms`, never in production), `none` (code requests answer 503).
2. **Where:** `apps/api/.env` (`dev_mailbox`). On servers leave it unset: it becomes `twilio` when `TWILIO_ACCOUNT_SID` is set.
3. **Value:** pick from the list.
4. **Format:** `twilio` | `dev_mailbox` | `none`.
5. **Optional.** Default: `dev_mailbox` outside production; in production `twilio` if `TWILIO_ACCOUNT_SID` is set, otherwise `none` (nobody can sign in). `dev_mailbox` is refused in production.
6. **Not a secret.**

#### `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`
1. **Purpose:** Twilio account credentials for sending sign-in codes (plan.md A7).
2. **Where:** staging and production VMs. Not locally (unless you want real texts in development).
3. **Value:** [console.twilio.com](https://console.twilio.com) → Account Dashboard → *Account Info*: "Account SID" and "Auth Token" (click to reveal). For staging you may use a sub-account.
4. **Format:** `ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` (AC + 32 hex); the token is 32 characters.
5. **Required for real SMS.** If one is set the other must be too, or the API refuses to start. Without both, production can't send codes.
6. **The auth token is a secret**; the SID is not, but keep both in `/opt/musa/.env` only. To rotate: Console → Account → API keys & tokens → *Auth tokens* → request a secondary token, swap, promote.

#### `TWILIO_MESSAGING_SERVICE_SID` (preferred) or `TWILIO_FROM`
1. **Purpose:** who the text comes from. A Messaging Service picks the right sender per country (a UK alphanumeric sender ID for +44, a number elsewhere).
2. **Where:** staging and production VMs (one of the two).
3. **Value:** Console → Messaging → Services → *Create Messaging Service* ("Musa sign-in codes", use case "Verify / 2FA") → add a sender (an alphanumeric ID such as `MusaTheory` for the UK, plus a number for countries that don't allow alphanumeric IDs, e.g. Bangladesh) → copy the "Messaging Service SID". Or put one sender in `TWILIO_FROM`.
4. **Format:** `MGxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`, or `TWILIO_FROM=+447700900123` / `TWILIO_FROM=MusaTheory` (max 11 characters).
5. **One of them is required** when Twilio is on; otherwise the API refuses to start.
6. **Not secrets.**

#### `STORAGE_PROVIDER`
1. **Purpose:** turns object storage (profile photos, backups) on: `s3` or `none`.
2. **Where:** `apps/api/.env` (`s3`, the SeaweedFS container), `.env.test`/CI (`none`). On servers leave it unset: it becomes `s3` when `S3_ENDPOINT` is set.
3. **Value:** pick.
4. **Format:** `s3` | `none`.
5. **Optional.** Default `s3` if `S3_ENDPOINT` is set, else `none`. With `none`, photo uploads answer 503 and backups can't run.
6. **Not a secret.**

#### `S3_ENDPOINT`
1. **Purpose:** the S3-compatible storage address.
2. **Where:** `apps/api/.env` (`http://localhost:8333`, SeaweedFS from `pnpm db:up`), staging and production VMs (Cloudflare R2).
3. **Value:** Cloudflare dashboard → R2 → *Overview* → "Account details" → S3 API. Buckets created with the **EU** jurisdiction use the `.eu.` address.
4. **Format:** `https://<account-id>.eu.r2.cloudflarestorage.com`.
5. **Required when storage is `s3`.**
6. **Not a secret.**

#### `S3_PUBLIC_ENDPOINT`
1. **Purpose:** only for local development, when the phone reaches storage at another address than the API does. Upload and download links are signed for this host.
2. **Where:** `apps/api/.env` only, when testing photos on an emulator or phone. **Never on servers.**
3. **Value:** Android emulator `http://10.0.2.2:8333`; a phone on your Wi-Fi `http://<your PC's LAN IP>:8333`.
4. **Format:** URL.
5. **Optional.** Without it links use `S3_ENDPOINT`, which a phone can't reach when it is `localhost`.
6. **Not a secret.**

#### `S3_REGION`
1. **Purpose:** signing region.
2. **Where:** everywhere storage is on.
3. **Value:** `auto` for R2; anything (e.g. `us-east-1`) for SeaweedFS.
4. **Format:** text.
5. **Optional.** Default `auto`.
6. **Not a secret.**

#### `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`
1. **Purpose:** storage credentials.
2. **Where:** `apps/api/.env` (the local `musa_local_only` pair, already in `.env.example`), staging and production VMs.
3. **Value:** Cloudflare → R2 → *Manage R2 API Tokens* → *Create API token* → permission "Object Read & Write", **"Apply to specific buckets only"**: that environment's files and backups buckets → Create. Copy "Access Key ID" and "Secret Access Key" (shown once). One token per environment.
4. **Format:** 32 and 64 hex characters.
5. **Required when storage is `s3`.**
6. **The secret key is a secret.** Server `.env` only. To rotate, make a new token, deploy, delete the old one.

#### `S3_FILES_BUCKET` and `S3_BACKUPS_BUCKET`
1. **Purpose:** the private bucket for profile photos, and the private bucket for database backups (worker only).
2. **Where:** everywhere storage is on.
3. **Value:** Cloudflare → R2 → *Create bucket* → name → Location: **Specify jurisdiction → European Union (EU)** → Create. Leave public access **off** on both. Suggested names: `musa-staging-files`, `musa-staging-backups`, `musa-prod-files`, `musa-prod-backups`.
4. **Format:** 3–63 lower-case letters, digits and `-`.
5. At least one is required when storage is `s3`. `S3_BACKUPS_BUCKET` is required when `BACKUP_ENABLED=true`.
6. **Not secrets.**

#### `S3_FORCE_PATH_STYLE`
1. **Purpose:** path-style URLs (`host/bucket/key`), which SeaweedFS needs.
2. **Where:** `apps/api/.env` (`true`). Leave unset on servers.
3. **Value:** —
4. **Format:** `true` | `false`.
5. **Optional.** Default `false`. Without it locally, SeaweedFS rejects requests.
6. **Not a secret.**

#### `BACKUP_ENABLED` and `BACKUP_RETENTION_DAYS`
1. **Purpose:** the worker's nightly `pg_dump` to `S3_BACKUPS_BUCKET` at 02:15 UTC, and how many days of backups to keep (older ones are deleted after each successful backup).
2. **Where:** staging and production VMs (`true`, `30`). `false` locally and in tests (needs `pg_dump` 17 on the PATH; the worker image has it).
3. **Value:** —
4. **Format:** `true` | `false`; whole days 7–365.
5. **Optional.** Defaults `false` and `30`. Off means no automatic backups (Neon's own point-in-time restore still covers a short window).
6. **Not secrets.**

#### `RESTORE_DATABASE_URL` (backup CLI only)
1. **Purpose:** the database `pnpm backup restore` writes into. Never read by the API or worker.
2. **Where:** your shell, for the one command. Not in any file.
3. **Value:** a new, empty Neon branch: Neon console → Branches → *Create branch* (`restore-test-<date>`) → Connect, pooling **off**.
4. **Format:** a `postgresql://` URL.
5. **Required for a restore.** Restoring over the live database also needs `--overwrite-live --confirm <dbname>`.
6. **Secret** (it holds a password). Type it in the shell; don't save it.

#### `SENTRY_DSN`
1. **Purpose:** where the API and worker send errors (scrubbed: no tokens, codes, phone numbers or request bodies).
2. **Where:** staging and production VMs. Optional locally.
3. **Value:** [sentry.io](https://sentry.io) (organisation created in the **EU / Frankfurt** data region) → *Projects* → *Create project* → Node.js → "musa-api" → *Settings* → *Client Keys (DSN)* → copy. One project for API and worker; `DEPLOY_ENV` separates staging from production.
4. **Format:** `https://<key>@o<org-id>.ingest.de.sentry.io/<project-id>`.
5. **Optional.** Without it errors are only logged on the server.
6. **Not strictly a secret** (anyone with it can send fake events), but keep it out of git.

#### `SENTRY_RELEASE`
1. **Purpose:** groups errors by deployed version.
2. **Where:** nowhere by hand: the Docker image sets it to the git SHA (build arg `GIT_SHA`).
3. —
4. Text, e.g. `9c90165…`.
5. **Optional.**
6. **Not a secret.**

#### `NEON_API_KEY` and `NEON_PROJECT_ID`
1. **Purpose:** the worker's weekly check (Mondays 09:00 UTC) of Neon compute usage; it warns in the log and Sentry at the alert percentage.
2. **Where:** the **production** VM (one check per project is enough).
3. **Value:** Neon console → your avatar → *Account settings* → *API keys* → *Create new API key* ("musa-usage-check"). Project ID: Neon console → project → *Settings* → *General* → "Project ID".
4. **Format:** `napi_…` (long random string); project ID like `quiet-river-12345678`.
5. **Optional.** `NEON_PROJECT_ID` is required if the key is set. Without the key there's no check (Neon's own usage emails still arrive).
6. **The API key is a secret** (it can manage the whole Neon account). Server `.env` only.

#### `NEON_COMPUTE_HOURS_LIMIT` and `NEON_USAGE_ALERT_PERCENT`
1. **Purpose:** your plan's monthly compute allowance (CU-hours) and when to warn.
2. **Where:** with the Neon key.
3. **Value:** Neon pricing page / Billing for your plan.
4. **Format:** number; whole percent 10–100.
5. **Optional.** Defaults `100` and `70`.
6. **Not secrets.**

### 1.3 Added in Phase 7 (repeated here)

#### `PUSH_PROVIDER`
1. **Purpose:** where push notifications go: `fcm` (Firebase), `log` (written to the API log, development only), `none` (skipped; the in-app list still works).
2. **Where:** `apps/api/.env` (`log`), `.env.test`/CI (`log`). Leave unset on servers: it becomes `fcm` when the key below is set.
3. —
4. `fcm` | `log` | `none`.
5. **Optional.** Default `log` outside production; in production `fcm` with a key, else `none`. `log` is refused in production; `fcm` without a key is refused everywhere.
6. **Not a secret.**

#### `FCM_SERVICE_ACCOUNT_JSON`
1. **Purpose:** lets the server send pushes through Firebase Cloud Messaging.
2. **Where:** staging and production VMs (use separate Firebase projects, or at least separate keys).
3. **Value:** [console.firebase.google.com](https://console.firebase.google.com) → project → ⚙ *Project settings* → *Service accounts* → *Generate new private key* → downloads a JSON file. Put it on one line as base64: `base64 -w0 musa-firebase-key.json` (macOS: `base64 -i musa-firebase-key.json`). Then delete the downloaded file.
4. **Format:** base64 text (or the raw JSON on one line).
5. **Optional.** Without it there are no pushes; notifications still appear in the app.
6. **Secret.** It can send pushes to every user. Server `.env` only; never in git, chat or CI logs.

### 1.4 Added in Phase 9 (LiveKit feasibility spike)

These exist only to test LiveKit. They are **off by default** and the spike routes are refused
in production. Phase 10 reuses `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` for the
real meeting room. Local setup: [LIVEKIT_SPIKE.md](LIVEKIT_SPIKE.md) §2.

#### `LIVEKIT_SPIKE_ENABLED`
1. **Purpose:** turns on the throwaway token route (`POST /api/v1/dev/livekit/token`) and the admin webhook list. The signed webhook receiver (`POST /api/v1/webhooks/livekit`) no longer needs it: since Phase 11 it is on whenever `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` are set.
2. **Where:** `apps/api/.env` on your computer. Never on production (the API refuses to start).
3. —
4. `true` | `false`.
5. **Optional.** Default `false`. When `true`, the next three are required.
6. **Not a secret.**

#### `LIVEKIT_URL`
1. **Purpose:** the WebSocket address phones connect to.
2. **Where:** `apps/api/.env`.
3. **Value:** local server: `ws://localhost:7880` (a real phone needs `ws://<your PC's LAN IP>:7880`). On the server: `wss://<VIDEO_DOMAIN>` (§2.1). LiveKit Cloud: [cloud.livekit.io](https://cloud.livekit.io) → your project → *Settings* → copy the `wss://<project>.livekit.cloud` URL.
4. **Format:** `ws://` or `wss://` URL.
5. **Optional** until the spike (or Phase 10) is on.
6. **Not a secret.**

#### `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`
1. **Purpose:** sign the short-lived participant tokens and check the signature on LiveKit's webhooks.
2. **Where:** `apps/api/.env`; on the app server `/opt/musa/.env`, with the same two values as on the video server (§2.1).
3. **Value:** local server: `devkey` and `musa_local_only_livekit_secret_0123456789` (they match `infra/docker/livekit/livekit.yaml`). LiveKit Cloud: project → *Settings* → *Keys* → *Create key*. The secret is shown once.
4. **Format:** key: 3+ characters. Secret: 16+ characters.
5. **Optional** until the spike (or Phase 10) is on.
6. **The secret is a secret.** Anyone with it can create a room token for any room. Server `.env` only; never in git, the mobile app or chat. The local key is a placeholder, not a secret.

#### `LIVEKIT_NODE_IP` (Docker only, not an API setting)
1. **Purpose:** the address the local LiveKit server tells phones to send media to.
2. **Where:** your shell, before `docker compose up -d livekit`.
3. **Value:** your computer's Wi-Fi/LAN address (`ipconfig` → IPv4). Needed only for a real phone; the default `127.0.0.1` works for apps on the same computer.
4. **Format:** IPv4 address.
5. **Optional.** **6. Not a secret.**

---

## 2. Deploy only (`/opt/musa/.env`)

| Name | Purpose | Value and format | Required | Secret |
| --- | --- | --- | --- | --- |
| `API_IMAGE`, `MIGRATE_IMAGE` | Which images to run. **Written by `deploy.sh`** on every deploy; set by hand only for a manual run. | `ghcr.io/<github-owner>/musa-api:<git-sha>` and `…/musa-migrate:<git-sha>` | Yes (compose refuses to start without them) | No |
| `API_DOMAIN` | The public API hostname. Caddy gets its HTTPS certificate for it. Point a DNS **A record** at the VM's public IP first. | `api-staging.example.co.uk` / `api.example.co.uk` | Yes | No |
| `WEB_DOMAIN` (**new in Phase 13**) | The join website's hostname. Add a second DNS **A record** (`join`) to the same VM first; Caddy then gets its certificate. Set it together with `WEB_BASE_URL`. | `join-staging.example.co.uk` / `join.example.co.uk`, without `https://` | No. Empty: no website | No |
| `OLD_API_DOMAIN` | The API's previous name, after moving to another domain. The name is built into the app, so keep it until everyone has the new version. | Production: `musatheory-api.duckdns.org` | No. Empty: off | No |
| `REDIRECT_DOMAINS` | Names that send people to `WEB_DOMAIN`, separated by a comma and a space. Each needs an A record to this VM. | Production: `www.musatheory.co.uk, musatheory-join.duckdns.org` | No. Empty: off | No |
| `ACME_EMAIL` | Let's Encrypt contact for certificate expiry warnings. | an address you read | Yes | No (personal data: keep it out of git) |

### 2.1 The video server (`/opt/musa-video/.env`)

**New on 2026-12-16.** Template: `infra/video/env.example`. Steps: [DEPLOYMENT_RUNBOOK.md §13](DEPLOYMENT_RUNBOOK.md).
All are required; it refuses to start without them.

| Name | Purpose | Value and format | Secret |
| --- | --- | --- | --- |
| `VIDEO_IP` | Where phones send sound and video | This server's public IPv4, from OVHcloud's email: `203.0.113.20` | No |
| `VIDEO_DOMAIN` | Where the app and website connect | DNS A record → this server: `video.example.co.uk` | No |
| `TURN_DOMAIN` | The way in for networks that allow only port 443 | A **second** name → this server: `turn.example.co.uk` | No |
| `API_DOMAIN` | Where attendance messages go | The same as on the app server | No |
| `ACME_EMAIL` | Certificate warnings | An address you read | No (personal data: keep it out of git) |
| `LIVEKIT_API_KEY` | Names the key | `openssl rand -hex 8`. Same on both servers | No |
| `LIVEKIT_API_SECRET` | Signs class tickets and attendance messages | `openssl rand -hex 32`. Same on both servers | **Yes** |

## 3. GitHub environment secrets (deploy workflow)

GitHub → repository → *Settings* → *Environments* → create `staging` and `production`
(production: tick *Required reviewers*, add yourself). In each, *Add environment secret*:

| Name | Purpose | How to get it | Format |
| --- | --- | --- | --- |
| `SSH_HOST` | The app server | OVHcloud → the app server's page → IPv4 | `203.0.113.10` |
| `SSH_PRIVATE_KEY` | Logs in as the `deploy` user | On your PC: `ssh-keygen -t ed25519 -C musa-deploy -f musa-deploy -N '""'`. The **public** half goes to `bootstrap-vm.sh`; paste the **private** file's whole contents here, then delete the file. One key per environment. | `-----BEGIN OPENSSH PRIVATE KEY-----` … |
| `SSH_KNOWN_HOSTS` | Pins the server's identity (no blind trust on first connect) | `ssh-keyscan -t ed25519 <vm-ip>` after bootstrapping; paste the line | `203.0.113.10 ssh-ed25519 AAAA…` |

All three are required for deploys. Without `SSH_HOST`, `staging` deploys are skipped; `production` fails at "SSH setup".
Optional *variable* (not a secret), same page: `LIVEKIT_HOSTS`, the addresses browsers use to reach LiveKit,
**needed with our own video server**: `https://video.example.co.uk wss://video.example.co.uk`. Empty means LiveKit Cloud.
`SSH_PRIVATE_KEY` is a secret. `GITHUB_TOKEN` (used to pull the images) is provided by GitHub.

## 4. Mobile app build values (`apps/mobile/config/<env>.json`)

Read at build time with `--dart-define-from-file=config/<env>.json`. These identify the app and
are in git. The two Google API keys are **not** in git: they go in `config/<env>.keys.json`
(git-ignored, copied from `keys.example.json`), passed as a second
`--dart-define-from-file=config/<env>.keys.json`. They do end up inside the app, so also restrict
each one to the app's package name or bundle ID: Google Cloud console → APIs & Services →
Credentials.

| Name | Purpose and how to get it | Format | Required |
| --- | --- | --- | --- |
| `APP_ENV` | `dev`, `staging` or `prod`. Already set in each file. | text | Yes |
| `API_BASE_URL` | The API's address. **Phase 8 changed the staging and prod files to a placeholder** (`https://REPLACE-WITH-…-API-DOMAIN.invalid`): put `https://<API_DOMAIN>` there once DNS is set. Dev is empty (the app uses the local API). | `https://api-staging.example.co.uk` | Yes for staging/prod builds (the app stops at launch without it) |
| `WEB_BASE_URL` (**new in Phase 13**) | The join website's address, so class links open the app. The same value as the server's. Replace the placeholder in the staging and prod files. After the first build with it, fill in `apps/web/app-links.json` (§4.1). | `https://join-staging.example.co.uk` | Optional. With the placeholder the app works, but links open the website |
| `FIREBASE_PROJECT_ID`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_ANDROID_APP_ID`, `FIREBASE_IOS_APP_ID`, `FIREBASE_IOS_BUNDLE_ID` | Firebase console → ⚙ *Project settings* → *General* → *Your apps* → add an Android app (package `com.musadrivingtheory.musa_theory`) and an iOS app (the bundle ID). From the Android app's `google-services.json`: `project_id`, `project_number` (sender ID), `api_key[0].current_key`, `mobilesdk_app_id`. From the iOS `GoogleService-Info.plist`: `API_KEY`, `GOOGLE_APP_ID`, `BUNDLE_ID`. Don't add those files to the project. The two API keys go in `<env>.keys.json` as `FIREBASE_ANDROID_API_KEY` and `FIREBASE_IOS_API_KEY`. | `1:123456789012:android:abc123…` etc. | Optional. With any key empty the app runs without push. |
| `SENTRY_DSN` (**new in Phase 8**) | Sentry → *Create project* → Flutter → "musa-app" → *Client Keys (DSN)*. | `https://<key>@o<org>.ingest.de.sentry.io/<project>` | Optional. Empty: no crash reporting. |

### 4.1 Class links opening the app (`apps/web/app-links.json`)

Phones open a link in the app only if the website names the app. None of this is secret; commit it.

| Name | How to get it | Format |
| --- | --- | --- |
| `androidCertSha256` | Every certificate the app is signed with. Play Console → *Test and release* → *App integrity* → *App signing key certificate* → SHA-256. For builds you install yourself: `keytool -list -v -keystore <your .jks>` → SHA256 | `["14:6D:E9:…"]` |
| `appleAppId` | `<Team ID>.com.musadrivingtheory.musaTheory`. Team ID: Apple Developer → *Membership*. Needs the paid account | `"A1B2C3D4E5.com.musadrivingtheory.musaTheory"` |

Empty values are fine: the link opens the website instead. For iPhone also set `JOIN_HOST` in
`apps/mobile/ios/Flutter/Release.xcconfig` to the website's hostname ([app README](../apps/mobile/README.md), "Class links").

## 5. Secret files

| File | Purpose | How to make it | Where it lives |
| --- | --- | --- | --- |
| `apps/mobile/android/key.properties` (**new**) + the upload keystore `.jks` | Signs Android release builds for Play. Without it, release builds are signed with the debug key (fine for local testing, refused by Play). | `keytool -genkey -v -keystore ~/musa-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload`, then copy `android/key.properties.example` to `android/key.properties` and fill in the path and passwords. | Your build machine only (both git-ignored). Back up the `.jks` and passwords in a password manager **and** offline: losing them means asking Google to reset the upload key. Enrol in Play App Signing so Google holds the app-signing key. |
| Firebase service-account JSON | See `FCM_SERVICE_ACCOUNT_JSON` | — | Delete after converting to base64. |
| Deploy SSH key pair | See `SSH_PRIVATE_KEY` | — | Private half only in GitHub; public half on the VM. |
| `/opt/musa/.env` | All server settings | Copy `infra/deployment/env.example` | The VM only, `chmod 600`, owner `deploy`. Keep a copy in your password manager. |

## 6. Local development changes in Phase 9

- `pnpm db:up` also starts a **LiveKit** development server (`ws://localhost:7880`, signal and
  media ports 7880–7882). Run it once after pulling Phase 9; it downloads about 60 MB.
- To try the spike, uncomment the `LIVEKIT_*` lines in your `apps/api/.env` (copy them from
  `apps/api/.env.example`).

## 7. Local development changes in Phase 8

- `pnpm db:up` now also starts **SeaweedFS** (S3 on `localhost:8333`) and creates the
  `musa-dev-files` and `musa-dev-backups` buckets. Run it once after pulling Phase 8.
- Copy the new storage lines from `apps/api/.env.example` into your `apps/api/.env`
  (`STORAGE_PROVIDER` … `S3_FORCE_PATH_STYLE`, `DEPLOY_ENV`, `BACKUP_*`). Without them photo
  upload answers 503; everything else works.
