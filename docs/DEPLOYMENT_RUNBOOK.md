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

1. [console.neon.tech](https://console.neon.tech) → *New project*: name `musa`, Postgres **17**,
   region **AWS Europe West 2 (London)**. The first branch, `main`, is production.
2. *Branches* → *New branch* `staging` from `main` **now, while it is empty**, so staging never
   holds a copy of real data.
3. On each branch, *Roles* → reset the role's password so staging and production differ.
4. *Connect* on each branch: copy the **pooled** string (`DATABASE_URL`) and the direct one
   (`DIRECT_URL`) into that environment's `/opt/musa/.env`.
5. Usage alerts: *Billing* (or project *Settings*) → turn on usage email alerts, and add
   `NEON_API_KEY` / `NEON_PROJECT_ID` on the production VM for the worker's weekly check.
6. Point-in-time restore: keep the plan's default history window; nightly backups to R2 (§8)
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
   (Ampere, Always Free; e.g. 2 OCPU / 12 GB for each of staging and production, within the free
   4 OCPU / 24 GB). Add **your own** SSH public key. Boot volume 50 GB.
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
   production VM). No proxying (grey cloud on Cloudflare DNS), so Caddy can get certificates.
2. Push the repository to GitHub. CI runs on every push and pull request.
3. *Settings* → *Environments*: `staging` and `production` (production with *Required
   reviewers*). Add `SSH_HOST`, `SSH_PRIVATE_KEY`, `SSH_KNOWN_HOSTS` to each.
4. *Settings* → *Actions* → *General* → Workflow permissions: "Read and write" is **not**
   needed; the deploy workflow asks for `packages: write` itself.

## 8. Deploying

- **Staging:** merge to `main`. When CI passes, *Deploy* builds `musa-api` and `musa-migrate`
  for arm64, pushes them to GHCR tagged with the commit SHA, and runs `deploy.sh` on the
  staging VM: pull → `migrate` (stops here and keeps the running version if it fails) → `up` →
  waits up to 2 minutes for `https://<API_DOMAIN>/health` → rolls back to the previous images if
  it never answers.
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
1. Neon → *Branches* → *New branch* `restore-test-<date>`, **from an empty schema / no data**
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

The app has one ID for all environments (separate staging/prod apps are deferred), so testers
install either the staging or the production build.

### Android: Play internal testing
1. Google Play Console (one-time $25 developer account) → *Create app* "Musa Theory".
2. Make the upload key and `android/key.properties` (ENVIRONMENT.md §5).
3. `flutter build appbundle --release --dart-define-from-file=config/staging.json`
   → `build/app/outputs/bundle/release/app-release.aab`.
4. *Testing* → *Internal testing* → *Create new release* → accept **Play App Signing** →
   upload the `.aab`. Add testers by email list; share the opt-in link.
5. Before the first upload Play needs: the privacy policy URL (`https://api.<domain>/privacy`),
   the *Data safety* form (phone number, name, photo: collected, not shared, encrypted in
   transit, deletion on request), content rating, and target audience (18+ / adults).
6. Bump `version:` in `pubspec.yaml` (`1.0.0+2`, …) for every upload.

### iOS: TestFlight (needs the Apple Developer account and a Mac)
1. developer.apple.com → *Identifiers* → register the bundle ID; App Store Connect → *New app*.
2. Xcode → Runner → *Signing & Capabilities*: your team, automatic signing, add *Push
   Notifications* and *Background Modes → Remote notifications*.
3. `flutter build ipa --release --dart-define-from-file=config/staging.json`, then upload the
   `.ipa` with Transporter or `xcrun altool`.
4. App Store Connect → *TestFlight* → *Internal testing* group → add testers. External testers
   need Beta App Review.
5. App Privacy answers match the Play *Data safety* form; the privacy URL is the same.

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
