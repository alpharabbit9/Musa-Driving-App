# Deployment runbook (Phase 8)

Step by step, the accounts and servers behind staging and production. Every value mentioned here
is described in [ENVIRONMENT.md](ENVIRONMENT.md). Do staging first, end to end; production is the
same with `prod` names, its own keys, and *Required reviewers* on the GitHub environment.

```
Phones ──HTTPS──► Caddy :443 ──► api :3000 ─┐
                  (Oracle VM, London)       ├─► Redis (same VM, not published)
                                worker ─────┤
                                            ├─► Neon Postgres (London)
                                            ├─► Cloudflare R2 (EU): files, backups
                                            ├─► Twilio (SMS), Firebase (push), Sentry (EU)
```

Order: Neon → R2 → Twilio → Firebase → Sentry → VM → DNS → GitHub → first deploy → monitoring
→ restore test → app builds.

## 1. Neon (database, London)

1. [console.neon.tech](https://console.neon.tech) → *New project*: name `musa-staging`,
   Postgres **17**, region **AWS Europe West 2 (London)**. Later, `musa-prod` the same way.
   **One project per environment, not one branch each:** the free plan's compute allowance
   (100 CU-hours a month in late 2026) and 1 GB of storage are per project, so separate
   projects give each environment its own allowance and keep staging away from real data.
2. Each project has its own role and password, so staging and production differ.
3. *Connect* in each project: copy the **pooled** string (`DATABASE_URL`) and the direct one
   (`DIRECT_URL`) into that environment's `/opt/musa/.env`.
4. Usage alerts: *Billing* (or project *Settings*) → turn on usage email alerts, and add
   `NEON_API_KEY` / `NEON_PROJECT_ID` on each VM (that environment's project ID) for the worker's weekly check.
5. Point-in-time restore: keep the plan's default history window; nightly backups to R2 (§8)
   cover longer.

## 2. Cloudflare R2 (EU)

1. Cloudflare → R2 → *Create bucket*, location **Specify jurisdiction → European Union**, for
   each of `musa-staging-files`, `musa-staging-backups`, `musa-prod-files`, `musa-prod-backups`.
   Public access stays **off**; no custom domain.
2. *Manage R2 API tokens* → one token per environment, "Object Read & Write", limited to that
   environment's two buckets → `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`.
3. `S3_ENDPOINT=https://<account-id>.eu.r2.cloudflarestorage.com`.
4. Optional extra safety for backups: on the backups bucket, *Settings* → *Object lifecycle
   rules* → delete after 35 days (the worker already deletes after `BACKUP_RETENTION_DAYS`).

## 3. Twilio (sign-in texts)

1. Create the account, upgrade it from trial (trial accounts only text verified numbers).
2. *Messaging* → *Regulatory compliance*: register the UK alphanumeric sender ID if Twilio asks
   for it; check the countries you need (UK, Bangladesh) under *Messaging* → *Settings* →
   *Geo permissions* and allow **only** those (limits SMS-pumping fraud).
3. *Messaging* → *Services* → create "Musa sign-in codes"; add the alphanumeric sender
   (`MusaTheory`) and a phone number for countries that don't allow alphanumeric IDs.
4. Copy Account SID, Auth Token and the Messaging Service SID into `/opt/musa/.env`.
5. Test: sign in on staging with your own UK number. The text reads "123456 is your Musa
   Driving Theory sign-in code…" and arrives within a minute.

## 4. Firebase (push)

1. One Firebase project per environment (`musa-staging`, `musa-prod`), Analytics off.
2. Add the Android app (`com.musadrivingtheory.musa_theory`) and, once the Apple account
   exists, the iOS app. Copy the values into `apps/mobile/config/<env>.json` (ENVIRONMENT.md §4).
3. *Service accounts* → *Generate new private key* → base64 → `FCM_SERVICE_ACCOUNT_JSON`.
4. iOS only: Apple Developer → *Keys* → new key with **Apple Push Notifications service** →
   download the `.p8` → Firebase → *Cloud Messaging* → *Apple app configuration* → upload it
   with the Key ID and Team ID. In Xcode, add the *Push Notifications* capability to Runner.

## 5. Sentry (errors, EU)

1. Create the organisation with data storage region **EU (Frankfurt)**.
2. Projects: `musa-api` (Node.js) and `musa-app` (Flutter). Copy each DSN.
3. *Settings* → *Security & Privacy*: turn on **Data scrubber** and **Use default scrubbers**,
   and turn **off** "Store native crash reports"/IP addresses (the app and API already scrub;
   this is a second layer).
4. Alerts: a rule "a new issue is created" → email, for both projects.

## 6. Oracle Cloud VM (one per environment)

1. Oracle Cloud account with home region **UK South (London)**.
2. *Compute* → *Instances* → *Create*: image **Ubuntu 24.04**, shape **VM.Standard.A1.Flex**
   (Ampere, Always Free). Oracle halved the free Arm allowance in 2026 to **2 OCPU / 12 GB in
   total**, so give each environment **1 OCPU / 6 GB** (staging now, production later). Add
   **your own** SSH public key. Boot volume 50 GB. London often answers "Out of capacity": try
   each availability domain, retry later, or upgrade the account to Pay As You Go (free
   resources stay free; set a budget alert first). Fallback: a Hetzner CAX11 (Arm, EU), which
   runs the same arm64 images.
3. *Networking* → the VCN → *Security lists* → *Default security list*: ingress rules for
   TCP **22**, **80** and **443** from `0.0.0.0/0` only; remove anything else. (SSH can't be
   limited to GitHub's addresses because they change; it is key-only, with fail2ban.)
4. Make the deploy key on your PC (ENVIRONMENT.md §3), then:
   ```
   scp infra/deployment/bootstrap-vm.sh ubuntu@<vm-ip>:
   ssh ubuntu@<vm-ip> 'sudo bash bootstrap-vm.sh "<contents of musa-deploy-staging.pub>"'
   ```
   It updates Ubuntu, turns on automatic security updates, installs Docker, creates the
   `deploy` user, turns off SSH passwords and root login, opens only 22/80/443 in the host
   firewall, and creates `/opt/musa` and `/opt/musa/site`.
5. Create the settings file:
   ```
   scp infra/deployment/env.example deploy@<vm-ip>:/opt/musa/.env
   ssh deploy@<vm-ip> 'chmod 600 /opt/musa/.env && nano /opt/musa/.env'
   ```
   Fill in every value (ENVIRONMENT.md §1–2). Keep a copy in your password manager.
6. `ssh-keyscan -t ed25519 <vm-ip>` → `SSH_KNOWN_HOSTS`.

## 7. DNS and GitHub

1. DNS for your domain: an **A record** `api-staging` → the staging VM's IP (and `api` → the
   production VM), and `join-staging` / `join` → the same IP for the join website (§7.1). No proxying (grey cloud on Cloudflare DNS), so Caddy can get certificates.
2. Push the repository to GitHub. CI runs on every push and pull request.
3. *Settings* → *Environments*: `staging` and `production` (production with *Required
   reviewers*). Add `SSH_HOST`, `SSH_PRIVATE_KEY`, `SSH_KNOWN_HOSTS` to each.
4. *Settings* → *Actions* → *General* → Workflow permissions: "Read and write" is **not**
   needed; the deploy workflow asks for `packages: write` itself.

### 7.1 The join website and class links

1. In the server's `.env`: `WEB_DOMAIN=join-staging.<domain>` and `WEB_BASE_URL=https://join-staging.<domain>`.
   Then deploy (§8), or `docker compose up -d` if this version is already running.
2. Open `https://join-staging.<domain>`: the code page. `https://join-staging.<domain>/api/v1/users` is a 404.
3. In the app, open a class → *Share link and code* → the link opens the website.
4. To open the **app** from links: put the same address in `apps/mobile/config/<env>.json`, fill in
   `apps/web/app-links.json` (ENVIRONMENT.md §4.1), deploy, then install a build signed with that certificate.
   Check `https://join-staging.<domain>/.well-known/assetlinks.json`, and on the phone: app info → *Open by default*
   shows the address as verified. Codes made before this setup have no link: make a new one.

A server bootstrapped before Phase 13 needs nothing extra; the deploy makes `/opt/musa/web`.

## 8. Deploying

- **Staging:** merge to `main`. When CI passes, *Deploy* builds `musa-api` and `musa-migrate`
  for arm64, pushes them to GHCR tagged with the commit SHA, and runs `deploy.sh` on the
  staging VM: pull → `migrate` (stops here and keeps the running version if it fails) → `up` →
  waits up to 2 minutes for `https://<API_DOMAIN>/health` → rolls back to the previous images if
  it never answers. Then it switches the join website to the files built from the same commit; a failed
  release leaves the website as it was.
- **Production:** *Actions* → *Deploy* → *Run workflow* → environment `production`, SHA of a
  commit already running on staging (empty = latest `main`). A reviewer approves; the same
  image is deployed. Nothing is rebuilt.
- **Manual roll back:** run the workflow again with the previous SHA. Migrations are
  expand-and-contract, so the previous version works with the newer schema.
- **First deploy:** the images are private. On the VM nothing else is needed; the workflow logs
  in with its own short-lived token and logs out after.
- **Look around on the VM:** `cd /opt/musa && docker compose ps`, `docker compose logs -f api`,
  `docker compose logs -f worker`.

Check after the first staging deploy:
- `https://api-staging.<domain>/health` answers `{"status":"ok"…}`; `/ready` answers too.
- `https://api-staging.<domain>/privacy` shows the privacy notice.
- `docker compose ps` shows api and worker *healthy*.
- The worker's start-up log line shows `backups: true` and `deploy: staging`.

## 9. Monitoring

- **Uptime:** an HTTP(S) monitor (UptimeRobot, Better Stack, or similar; free tier) on
  `https://api.<domain>/health` every 5 minutes, alert after 2 failures, to email and phone.
  One for staging too, with email only.
- **Errors:** Sentry alerts (§5). The worker also reports jobs that failed for good, and the
  Neon usage warning.
- **Neon compute:** Neon's own usage emails plus the worker's weekly check.
- **Disk:** Docker logs are capped (5 × 10 MB per container). Check `df -h` monthly.

## 10. Backups and the restore test

The worker runs `pg_dump` (custom format) at 02:15 UTC into
`postgres/<env>/YYYY/MM/musa-<env>-<timestamp>.dump` in the backups bucket, and deletes dumps
older than 30 days after each success. A failed backup is logged and reported to Sentry.

Run by hand on the VM:
```
cd /opt/musa
docker compose run --rm worker node dist/cli/backup.js list
docker compose run --rm worker node dist/cli/backup.js run
```

**Restore test (do it before beta, then every 3 months):**
1. Neon (the staging project) → *Branches* → *New branch* `restore-test-<date>`, **from an empty schema / no data**
   if offered, or create an empty database `restore_test` on the staging branch. Copy its direct
   (unpooled) URL.
2. On the VM (type the URL; the leading space keeps it out of shell history):
   ```
    read -rs RESTORE_DATABASE_URL && export RESTORE_DATABASE_URL
   cd /opt/musa
   docker compose run --rm -e RESTORE_DATABASE_URL worker node dist/cli/backup.js restore --key latest
   ```
3. It prints the restored migrations (the latest should match production), and the number of
   users and audit rows. Compare with the live counts in the admin app.
4. Write the date, the backup used and the time it took in the release notes. Delete the test
   branch.

Restoring over the **live** database (only in an emergency, after taking a fresh backup) also
needs `--overwrite-live --confirm <database name>`; the CLI refuses otherwise.

## 11. Mobile releases

Listing text, privacy forms and permission answers: [STORE_RELEASE.md](STORE_RELEASE.md).

The app has one ID for all environments (separate staging/prod apps are deferred), so testers
install either the staging or the production build.

### Android: Play internal testing
1. Google Play Console (one-time $25 developer account) → *Create app* "Musa Theory".
2. Make the upload key and `android/key.properties` (ENVIRONMENT.md §5).
3. `flutter build appbundle --release --dart-define-from-file=config/staging.json --dart-define-from-file=config/staging.keys.json`
   → `build/app/outputs/bundle/release/app-release.aab`.
4. *Testing* → *Internal testing* → *Create new release* → accept **Play App Signing** →
   upload the `.aab`. Add testers by email list; share the opt-in link.
5. Before the first upload Play needs: the privacy policy URL (`https://api.<domain>/privacy`),
   the *Data safety* form, content rating, target audience and the foreground-service
   declaration: answers in STORE_RELEASE.md §5–6.
6. Bump `version:` in `pubspec.yaml` (`1.0.0+2`, …) for every upload. The server can refuse builds
   older than a given number: [RUNBOOKS.md §7](RUNBOOKS.md#7-making-everyone-update-the-app).

### iOS: TestFlight (needs the Apple Developer account and a Mac)
1. developer.apple.com → *Identifiers* → register the bundle ID; App Store Connect → *New app*.
2. Xcode → Runner → *Signing & Capabilities*: your team, automatic signing, add *Push
   Notifications* and *Background Modes → Audio* and *Remote notifications* (both are already in
   `Info.plist`; Xcode should show them ticked).
3. `flutter build ipa --release --dart-define-from-file=config/staging.json --dart-define-from-file=config/staging.keys.json`, then upload the
   `.ipa` with Transporter or `xcrun altool`.
4. App Store Connect → *TestFlight* → *Internal testing* group → add testers. External testers
   need Beta App Review.
5. App Privacy answers: STORE_RELEASE.md §4. The privacy URL is the same.

## 12. Before inviting beta testers

- Fill in the `[bracketed]` placeholders in `infra/deployment/site/privacy.html` (legal name,
  address, privacy email, ICO number), add the same contact details to the app's privacy
  screen (`apps/mobile/lib/features/legal/privacy_notice_screen.dart`, which says "contact the
  school office"), and have both reviewed (UK GDPR). Pay the ICO data protection fee if it
  applies.
- Set retention in the admin app (Admin → Manage → Platform settings → Data retention).
- Make the first admin (no seed data on servers):
  `docker compose run --rm worker node dist/cli/admin-create.js --phone <number> --name "<full name>"`.
- Run [BETA_CHECKLIST.md](BETA_CHECKLIST.md).

## 13. LiveKit (live classes)

On LiveKit Cloud; for our own server see [ADR-010](decisions/ADR-010-video-hosting.md).

1. One LiveKit project for each environment, in the school's account. *Settings* → region pinning: Europe / UK
   if the plan offers it.
2. *Settings* → *Keys* → create. Put `LIVEKIT_URL` (`wss://…`), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in the
   server's `.env`, then `docker compose up -d`. Leave `LIVEKIT_SPIKE_ENABLED` off.
3. *Settings* → *Webhooks* → `https://<API_DOMAIN>/api/v1/webhooks/livekit`, signed with the same key. **Without
   it there is no attendance.**
4. Admin app → *Platform settings* → turn **video** on.
5. Test: one class, two phones. Attendance must show both a few minutes after it ends.

## 14. Going to production

Every value is new: nothing is copied from staging.

1. Sections 1–7 again for production: Neon project `musa-prod`, buckets `musa-prod-*`, its own Twilio key,
   Firebase project, secrets, VM and DNS record. Then §13.
2. Deploy staging's tested commit to production (§8). The migrations run first; if one fails, the old version
   keeps running.
3. First admin, then a **second** admin (§12; [RUNBOOKS.md §1](RUNBOOKS.md)).
4. Uptime monitor on the production address. `docker compose stop api` for 10 minutes: the alert arrives.
5. Take a backup, and restore it into a test database (§10).
6. Agree who answers when something breaks during a class, and that they can open
   [RUNBOOKS.md](RUNBOOKS.md), the server and each provider's site.
7. [BETA_CHECKLIST.md](BETA_CHECKLIST.md) against production. Then the stores ([STORE_RELEASE.md](STORE_RELEASE.md)).

## 15. Rehearsals

| Date | What | Result |
| --- | --- | --- |
| 2026-12-15 | **On the development PC:** production images; migrations on an empty database; API and worker with the server's limits (not root, read-only disk, capped memory) | Healthy at 125 MB and 164 MB. Clean stop |
| 2026-12-15 | **`deploy.sh` with stand-in commands** | Good release goes live. Failed migration: old version kept. Unhealthy release: rolled back |
| 2026-12-15 | **Backup and restore, locally** | [RUNBOOKS.md §6](RUNBOOKS.md) |
| | **The same on the staging server, through GitHub Actions: still to do** | |
