# Setup guide: everything to do before Phase 9

Written 2026-12-11. This is the to-do list for the product owner. It covers every account, key
and device that Phase 8 (staging and the internal beta) and Phase 9 (the LiveKit spike on real
phones) need. The code for both phases is already built.

- Click-by-click steps for each provider: [DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md).
- Full detail for each setting: [ENVIRONMENT.md](ENVIRONMENT.md).

Prices and free allowances change often. Check each provider's pricing page on the day you
sign up.

---

## 0. Changes since the runbook was written

| What changed | Effect | What to do |
| --- | --- | --- |
| **Oracle cut its Always Free Arm allowance in half** in 2026, from 4 CPUs / 24 GB to **2 CPUs / 12 GB** in total. | Two free VMs of 2 CPU / 12 GB each no longer fit. | Make the staging VM **1 CPU / 6 GB**. That leaves 1 CPU / 6 GB free for production later. API + worker + Redis + Caddy fit easily. |
| **Oracle London often shows "Out of capacity"** for Arm VMs. | The VM may not create on the first try. | Try each availability domain, or retry later. Many people report that upgrading the account to *Pay As You Go* fixes this; the free resources stay free. If you upgrade, set a £1 budget alert first. |
| **Neon's free plan gives 100 compute-hours a month per project**, and 1 GB of storage per project. | Branches in one project share the same 100 hours. | Make **two projects**, `musa-staging` and `musa-prod`, instead of one project with two branches. Each then gets its own 100 hours. |
| **The GitHub repository is public.** | Anyone can read the code. No secrets are in it (checked 2026-12-11). On the free plan, GitHub environments, environment secrets and required reviewers only work in public repositories. | Keep it public for now, or make it private and pay for GitHub Pro (about $4/month) so environment secrets still work. Never commit a real key either way. |
| **Every push to `main` triggers the Deploy workflow.** | Until the staging VM and its GitHub secrets exist, the deploy step fails (red ✗). | This is expected, not a bug. It goes green after step 8 below. |

---

## 1. Costs at a glance

| Need | Free option | Best option | Recommended now |
| --- | --- | --- | --- |
| Database | **Neon Free** (London): 100 compute-hours and 1 GB per project | Neon Launch (paid, usage-based) when usage passes ~70% | Neon Free, two projects |
| Server (API, worker, Redis) | **Oracle Always Free** Arm VM in London (2 CPU / 12 GB total) | **Hetzner CAX11** (Arm, about €6.50/month, Germany = EU). Matches our Arm images with no changes. A London x86 VM (DigitalOcean, Vultr; about $6/month) would need the images built for x86 too | Oracle Free; Hetzner if Oracle has no capacity |
| Domain for HTTPS | **DuckDNS** subdomain (e.g. `musa-staging.duckdns.org`) works with our automatic HTTPS | A real domain: the school's own, or a new `.co.uk` (about £5–10/year at a near-cost registrar such as Cloudflare Registrar or Porkbun) | The school's domain if it has one; DuckDNS is fine for staging |
| File storage + backups | **Cloudflare R2**: 10 GB, 1M writes and 10M reads a month, no download fees. Cloudflare asks for a card to turn R2 on but doesn't charge inside the free tier | Same | R2 |
| Sign-in texts (SMS) | **Twilio trial**: free credit, but texts go only to numbers you verify one by one, and they start with a "trial account" line | **Twilio, upgraded** (pay as you go). About $0.04–0.06 per UK text; Bangladesh costs more (check the price page) | Trial for the first testers; upgrade before the client's own people join |
| Push notifications | **Firebase (Spark, free)**. Push is free with no limit | Same | Firebase |
| Error reports | **Sentry Developer (free)**: 1 user, about 5,000 errors a month | Sentry Team when more people need access | Sentry free, EU region |
| Uptime alerts | **UptimeRobot** free (5-minute checks) or **Better Stack** free | Same | UptimeRobot |
| Android test builds | **Firebase App Distribution** (free; send the APK to testers by email) | **Google Play internal testing** ($25 once). Needed for the store later anyway | App Distribution now; Play when you're ready to pay |
| iOS test builds | **None.** Apple charges for TestFlight and for push | **Apple Developer Program, $99/year** | Required for any iPhone tester |
| Mac for iOS builds | **Codemagic** free (500 macOS minutes a month, personal account), or GitHub Actions macOS runners (free in a public repository) | Your own Mac (simplest for the Phase 9 iOS screen-share work in Xcode) | Codemagic for builds. Phase 9 needs Xcode once (see §5) |
| UK data protection | — | **ICO data protection fee** (around £52/year for a small organisation; check ico.org.uk/fee) | Required if the school isn't already registered |
| Video (Phase 9 testing) | **LiveKit local server** (already in `pnpm db:up`), or **LiveKit Cloud Build** (free, 5,000 minutes, 100 connections) | LiveKit Cloud Ship (from $50/month) for real 150-student classes (decided in Phase 9) | Local server + free Cloud account |

**Minimum spend to run the beta:** $99/year (Apple), plus a few pounds of SMS. Optional extras:
$25 for Play, about £5–10 for a domain, and the ICO fee.

---

## 2. The checklist, in order

Tick each step as you go. "→" shows which settings come out of a step; section 3 says where
each one goes.

### Step 1. Generate the five server secrets (5 minutes, free)
On your PC, in PowerShell, run this **five times** and keep each line in your password manager:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
→ `ACCESS_TOKEN_SECRET`, `IDENTIFIER_HASH_SECRET`, `REFRESH_TOKEN_HASH_SECRET`,
`OTP_HASH_SECRET`, `JOIN_CODE_HASH_SECRET`. Production gets five *different* values later.

### Step 2. Neon: the database (15 minutes, free)
1. Sign up at neon.com. Create the project **`musa-staging`**: Postgres **17**, region **AWS Europe West 2 (London)**.
2. *Connect* → the database `musa` (create it if asked) → copy the string **with pooling on** → `DATABASE_URL`. Copy it again **with pooling off** → `DIRECT_URL`.
3. Account settings → *API keys* → create `musa-usage-check` → `NEON_API_KEY`.
4. Project *Settings* → General → *Project ID* → `NEON_PROJECT_ID`.
5. Turn on Neon's usage emails.
6. Create `musa-prod` the same way only when you go to production (Phase 12).

### Step 3. Cloudflare R2: photos and backups (15 minutes, free)
1. Sign up at cloudflare.com → R2 → add a card to turn R2 on.
2. Create the buckets `musa-staging-files` and `musa-staging-backups`. For each, set Location → **Specify jurisdiction → European Union**, and leave public access **off**.
3. *Manage R2 API tokens* → *Create* → "Object Read & Write", limited to those two buckets → `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. The secret is shown once.
4. R2 overview → your account ID → `S3_ENDPOINT` = `https://<account-id>.eu.r2.cloudflarestorage.com`.

### Step 4. Twilio: sign-in texts (20 minutes; trial free)
1. Sign up at twilio.com. The trial gives free credit and a trial phone number.
2. Messaging → Settings → *Geo permissions*: allow **only** the United Kingdom and Bangladesh.
3. **Trial:** Phone Numbers → *Verified Caller IDs* → add every tester's number (each one gets a code to confirm). Use the trial number as `TWILIO_FROM`.
4. **After upgrading (best):**
   - Messaging → Services → create "Musa sign-in codes".
   - Add the alphanumeric sender `MusaTheory` (register it if Twilio asks) and one phone number.
   - This gives `TWILIO_MESSAGING_SERVICE_SID`; remove `TWILIO_FROM`.
5. Account dashboard → `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`.

### Step 5. Firebase: push (20 minutes, free)
1. console.firebase.google.com → create the project `musa-staging`, with Analytics off.
2. *Add app* → Android, package `com.musadrivingtheory.musa_theory`.
   - Download `google-services.json` but **don't add it to the project**.
   - Copy these values out of it: `project_id` → `FIREBASE_PROJECT_ID`, `project_number` → `FIREBASE_MESSAGING_SENDER_ID`, `api_key[0].current_key` → `FIREBASE_ANDROID_API_KEY`, `mobilesdk_app_id` → `FIREBASE_ANDROID_APP_ID`.
3. iOS (after step 11): *Add app* → iOS, using the bundle ID.
   - From `GoogleService-Info.plist`: `API_KEY` → `FIREBASE_IOS_API_KEY`, `GOOGLE_APP_ID` → `FIREBASE_IOS_APP_ID`, `BUNDLE_ID` → `FIREBASE_IOS_BUNDLE_ID`.
   - Then upload an APNs key: Apple Developer → *Keys* → new key with Apple Push Notifications service. In Firebase, *Cloud Messaging* → *Apple app configuration*, upload it with the Key ID and Team ID.
4. ⚙ *Project settings* → *Service accounts* → *Generate new private key* → turn the downloaded file into one line of base64 and copy it:
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\Downloads\<downloaded-file>.json")) | Set-Clipboard
   ```
   → `FCM_SERVICE_ACCOUNT_JSON`. Then **delete the downloaded file**.
5. In Google Cloud console → APIs & Services → Credentials, restrict the two API keys to the app's package and bundle ID.

### Step 6. Sentry: error reports (10 minutes, free)
1. sentry.io → create the organisation with the data region **EU (Frankfurt)**.
2. Create the project `musa-api` (Node.js) → `SENTRY_DSN` for the server. Create the project `musa-app` (Flutter) → `SENTRY_DSN` for the app.
3. Settings → Security & Privacy: turn on the *Data scrubber* and *Use default scrubbers*, and turn off storing IP addresses.
4. Add an alert rule: "a new issue is created" → email.

### Step 7. Domain (10 minutes; free or about £5–10/year)
- **Free:** duckdns.org → sign in → add `musa-staging` → after step 8, put the VM's IP in it → `API_DOMAIN=musa-staging.duckdns.org`.
- **Best:** in your domain's DNS, add an **A record** `api-staging` → the VM's IP, with **no proxy** (grey cloud on Cloudflare) → `API_DOMAIN=api-staging.<your-domain>`.
- **The join website** needs its own second name, pointing at the same IP: `musa-staging-join` on DuckDNS, or an A record `join-staging`. Then `WEB_DOMAIN=musa-staging-join.duckdns.org` and `WEB_BASE_URL=https://musa-staging-join.duckdns.org`.
- `ACME_EMAIL` = an address you read; certificate warnings go there.

### Step 8. The server (45–60 minutes; free on Oracle)
1. **Oracle:** sign up with home region **UK South (London)** (a card check is needed).
2. Make the deploy key on your PC:
   ```powershell
   ssh-keygen -t ed25519 -C musa-deploy-staging -f "$HOME\.ssh\musa-deploy-staging" -N '""'
   ```
   - The `.pub` file is the public half; it goes to the VM.
   - The other file is the private half; it goes to GitHub (step 9).
3. Compute → Instances → Create:
   - **Ubuntu 24.04**, shape **VM.Standard.A1.Flex**, **1 OCPU / 6 GB**, 50 GB boot volume.
   - Add *your own* SSH public key (not the deploy key).
   - If you see "Out of capacity", see §0.
4. The VCN's default security list: allow ingress only on TCP 22, 80 and 443.
5. Run `bootstrap-vm.sh` with the deploy key's public half, then fill in `/opt/musa/.env` from `infra/deployment/env.example`. Runbook §6 has the commands.
6. `ssh-keyscan -t ed25519 <vm-ip>` → `SSH_KNOWN_HOSTS`.
7. **Hetzner instead:** create a CAX11 with Ubuntu 24.04 in Falkenstein or Nuremberg, add your SSH key, and do steps 4–6 the same way (Hetzner's firewall in place of the security list).

### Step 9. GitHub (10 minutes, free while the repo is public)
1. Repository → Settings → *Environments* → create **`staging`**.
2. Add the environment secrets `SSH_HOST` (VM IP), `SSH_PRIVATE_KEY` (the whole private key file from step 8), and `SSH_KNOWN_HOSTS`.
3. Then delete the private key file from your PC, or keep it only in your password manager.
4. Later, create **`production`** with *Required reviewers* = you.

### Step 10. First deploy and checks (30 minutes)
1. Re-run the failed **Deploy** workflow (Actions → Deploy → *Re-run*), or push any commit.
2. Check that these work:
   - `https://<API_DOMAIN>/health` answers ok.
   - `/privacy` shows the notice.
   - On the VM, `docker compose ps` shows `api` and `worker` as healthy.
3. Create the first admin on the VM:
   `docker compose run --rm worker node dist/cli/admin-create.js --phone <number> --name "<name>"`.
4. Add an **UptimeRobot** monitor on `https://<API_DOMAIN>/health` every 5 minutes.
5. Do the **restore test**, runbook §10. Use a new branch in `musa-staging` as the restore target.

### Step 11. App builds for testers
> **Decided 2026-12-11:** the Apple Developer and Google Play accounts wait until the whole app
> is complete. Until then Android testers install the APK directly or through Firebase App
> Distribution (both free), and there are no iPhone testers. Items 3 and 4 below are on hold.

1. Set `API_BASE_URL=https://<API_DOMAIN>` in `apps/mobile/config/staging.json`, along with the `FIREBASE_*` IDs and `SENTRY_DSN`. Put the two Google API keys in `config/staging.keys.json` (git-ignored; copy `keys.example.json`). **Never commit them:** the repository is public.
2. **Android, free:**
   - `flutter build apk --release --dart-define-from-file=config/staging.json --dart-define-from-file=config/staging.keys.json`.
   - Upload the APK to Firebase → *App Distribution* and add testers by email.
3. **Android, best:** Play Console ($25) → internal testing.
   - Needs the upload key: `keytool` → `android/key.properties` (ENVIRONMENT.md §5). Back it up.
   - Also needs the privacy URL, *Data safety*, content rating and target audience (runbook §11).
4. **iOS (Apple Developer, $99/year):**
   - Register the bundle ID and create the app in App Store Connect.
   - Build on a Mac, or on Codemagic with automatic signing (an App Store Connect API key goes into Codemagic, not the repo), then upload to TestFlight.
   - Then finish Firebase step 5.3.

### Step 12. Privacy and the beta
1. Fill in the `[bracketed]` details:
   - In `infra/deployment/site/privacy.html` and the app's privacy screen: legal name, address, privacy email and ICO number.
   - Pay the ICO fee if the school isn't registered.
2. Confirm the retention periods with the client and set them in Admin → Manage → Platform settings.
3. Run [BETA_CHECKLIST.md](BETA_CHECKLIST.md) on 2 Android phones and 2 iPhones, from the UK and Bangladesh.

---

## 3. Every setting, by where it goes

### 3.1 Staging server: `/opt/musa/.env` on the VM (never in git; `chmod 600`)

| Setting | From step | Secret | Example |
| --- | --- | --- | --- |
| `API_DOMAIN` | 7 | no | `api-staging.example.co.uk` |
| `WEB_DOMAIN` | 7 | no | `join-staging.example.co.uk`; empty for no join website |
| `WEB_BASE_URL` | 7 | no | `https://` + `WEB_DOMAIN`; also in `apps/mobile/config/<env>.json` |
| `ACME_EMAIL` | 7 | no (personal) | `ops@example.co.uk` |
| `DEPLOY_ENV` | — | no | `staging` |
| `DATABASE_URL` | 2 | **yes** | `postgresql://…-pooler.eu-west-2.aws.neon.tech/musa?sslmode=require&channel_binding=require` |
| `DIRECT_URL` | 2 | **yes** | the same without `-pooler` |
| `ACCESS_TOKEN_SECRET`, `IDENTIFIER_HASH_SECRET`, `REFRESH_TOKEN_HASH_SECRET`, `OTP_HASH_SECRET`, `JOIN_CODE_HASH_SECRET` | 1 | **yes** | 64 hex characters each |
| `TWILIO_ACCOUNT_SID` | 4 | no | `AC…` (34 characters) |
| `TWILIO_AUTH_TOKEN` | 4 | **yes** | 32 characters |
| `TWILIO_FROM` (trial) **or** `TWILIO_MESSAGING_SERVICE_SID` (upgraded) | 4 | no | `+447…` / `MG…` |
| `FCM_SERVICE_ACCOUNT_JSON` | 5 | **yes** | base64 on one line |
| `S3_ENDPOINT` | 3 | no | `https://<account-id>.eu.r2.cloudflarestorage.com` |
| `S3_REGION` | — | no | `auto` |
| `S3_ACCESS_KEY_ID` | 3 | no | 32 hex |
| `S3_SECRET_ACCESS_KEY` | 3 | **yes** | 64 hex |
| `S3_FILES_BUCKET` / `S3_BACKUPS_BUCKET` | 3 | no | `musa-staging-files` / `musa-staging-backups` |
| `BACKUP_ENABLED` / `BACKUP_RETENTION_DAYS` | — | no | `true` / `30` |
| `SENTRY_DSN` | 6 (`musa-api`) | keep private | `https://<key>@o<org>.ingest.de.sentry.io/<id>` |
| `NEON_API_KEY` | 2 | **yes** | `napi_…` |
| `NEON_PROJECT_ID` | 2 | no | `quiet-river-12345678` |
| `NEON_COMPUTE_HOURS_LIMIT` / `NEON_USAGE_ALERT_PERCENT` | — | no | `100` / `70` |
| `SERVICE_NAME`, `LOG_LEVEL`, `APP_TIMEZONE`, `CORS_ALLOWED_ORIGINS` | already filled in the template | no | leave as they are |
| `API_IMAGE`, `MIGRATE_IMAGE` | written by each deploy | no | leave them |

**Don't set** `NODE_ENV`, `REDIS_URL`, `TRUST_PROXY_HOPS` (the compose file sets them), or
`SMS_PROVIDER`, `PUSH_PROVIDER`, `STORAGE_PROVIDER`. Those three switch themselves on when
their keys are present.

**Skipping an optional service:** leave its lines blank (e.g. `SENTRY_DSN=`). A blank value
counts as "not set" (fixed 2026-12-11; before that the API refused to start). Exception: if you
skip R2, also blank `S3_ENDPOINT` (the template has a placeholder there) and set
`BACKUP_ENABLED=false`.

**What breaks without each:**
- No database URL or secrets: the API won't start.
- No Twilio: nobody can get a sign-in code (503).
- No Firebase key: no pushes, but the in-app list still works.
- No R2: photo upload answers 503 and there are no backups.
- No Sentry or Neon key: errors and usage are only logged.

### 3.2 GitHub → Settings → Environments → `staging` → secrets

| Secret | From step | Example |
| --- | --- | --- |
| `SSH_HOST` | 8 | `203.0.113.10` |
| `SSH_PRIVATE_KEY` | 8 | `-----BEGIN OPENSSH PRIVATE KEY-----…` (whole file) |
| `SSH_KNOWN_HOSTS` | 8 | `203.0.113.10 ssh-ed25519 AAAA…` |

### 3.3 App build values: `apps/mobile/config/staging.json` (in git; not secret)

`API_BASE_URL`, `WEB_BASE_URL`, `FIREBASE_PROJECT_ID`, `FIREBASE_MESSAGING_SENDER_ID`,
`FIREBASE_ANDROID_APP_ID`, `FIREBASE_IOS_APP_ID`, `FIREBASE_IOS_BUNDLE_ID`, `SENTRY_DSN` (the `musa-app` one).

### 3.4 Secret files (never in git)

| File | Where it lives |
| --- | --- |
| Deploy SSH key pair | Public half on the VM; private half only in GitHub and your password manager |
| Firebase service-account JSON | Delete it after step 5.4 |
| `apps/mobile/android/key.properties` + upload `.jks` (Play only) | Your PC, plus a backup in your password manager **and** offline |
| `apps/mobile/config/staging.keys.json` (`FIREBASE_ANDROID_API_KEY`, `FIREBASE_IOS_API_KEY`) | Your PC only |
| APNs `.p8` key (iOS) | Uploaded to Firebase; keep a backup offline |

### 3.5 Your own PC (`apps/api/.env`)

Nothing new is needed. To test the LiveKit spike on a phone, add the `LIVEKIT_*` lines (§4).

---

## 4. Before Phase 9 (the LiveKit spike on real devices)

The spike's code is already built ([LIVEKIT_SPIKE.md](LIVEKIT_SPIKE.md)). What it still needs is
on your side:

| Need | Free option | Best option |
| --- | --- | --- |
| Video server for testing | The **local LiveKit** in `pnpm db:up` (phones on the same Wi-Fi) | **LiveKit Cloud Build** (free) for tests from outside your network, such as Bangladesh → London |
| Android device | Any Android 7+ phone; Android 14+ preferred, since it has the strictest screen-share rules | 2 phones (one recent, one mid-range) |
| iPhone/iPad | — | An iPhone or iPad on iOS 15+ |
| Mac + Xcode | None. The iOS screen-share extension has to be added in Xcode once | Your own Mac, or a borrowed or rented one (e.g. a cloud Mac by the hour) |
| Apple Developer | — (required for the App Group and signing the extension) | $99/year, the same account as step 11 |
| Client decision | — | Class hours per month and class sizes, for the video budget (LIVEKIT_SPIKE.md §8) |

**Phase 9 settings in `apps/api/.env` on your PC only. Never on a server.**

| Setting | Value | Secret |
| --- | --- | --- |
| `LIVEKIT_SPIKE_ENABLED` | `true` | no |
| `LIVEKIT_URL` | `ws://<your PC's Wi-Fi IP>:7880` for the local server; `wss://<project>.livekit.cloud` for Cloud | no |
| `LIVEKIT_API_KEY` | `devkey` locally; Cloud: project → Settings → Keys → Create | no |
| `LIVEKIT_API_SECRET` | `musa_local_only_livekit_secret_0123456789` locally; Cloud: shown once at key creation | **yes** for Cloud |
| `LIVEKIT_NODE_IP` (shell variable for Docker, not `.env`) | your PC's Wi-Fi IP (`ipconfig`) | no |

Also allow ports 7880/tcp, 7881/tcp and 7882/udp through Windows Firewall for private networks.

---

## 5. What to send back when you're done

Never send keys or passwords in chat. Tell me only:
- the API domain;
- that each step is done, or which one failed and the exact error text;
- whether testers will use Firebase App Distribution or Play, and whether there is a Mac.

I'll then:
- check the deploy logs and fix anything that breaks;
- update `config/staging.json`;
- add the URL and contact details to the privacy notice;
- run the beta checklist with you.
