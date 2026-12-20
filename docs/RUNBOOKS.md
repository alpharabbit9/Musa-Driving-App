# Runbooks

What to do when something happens on a live server. Setup is in
[DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md); every setting is in [ENVIRONMENT.md](ENVIRONMENT.md).

Commands run **on the server**, in `/opt/musa`:

```
ssh deploy@<vm-ip>
cd /opt/musa
```

`.env` is only read when containers are created, so after editing it always run
`docker compose up -d` (not `restart`).

| Problem | Go to |
| --- | --- |
| Someone lost or changed their phone | [1](#1-lost-stolen-or-changed-phone) |
| The app is down, or a class can't start | [2](#2-something-is-broken) |
| Personal data may have leaked | [3](#3-personal-data-may-have-leaked) |
| A key leaked, or it's time to change one | [4](#4-changing-keys) |
| A free plan is running out | [5](#5-outgrowing-a-free-plan) |
| The database is damaged | [6](#6-restoring-the-database) |
| Old versions of the app must stop working | [7](#7-making-everyone-update-the-app) |
| Someone asks for, or wants to delete, their data | [UK_GDPR.md §4](UK_GDPR.md#4-requests-from-people) |

---

## 1. Lost, stolen or changed phone

One account is signed in on one phone at a time, so a lost phone blocks the next sign-in with
"Already signed in elsewhere". Only an admin can clear it.

1. Check it is them: ask for their name and group, and ring back on the number on their account.
   Never act on a message alone: whoever holds the number can sign in.
2. Admin app → *People* → the person → **Sign out this device**. It takes effect at once, and takes
   the old phone out of a live class.
3. They sign in on the new phone with a texted code.

**Phone stolen with the SIM inside:** the thief can receive codes. *Suspend account* first. The
person gets the number blocked or moved by their network, then *Reactivate*.

**New number:** accounts can't change number. Make a new account with the new number, add it to the
group, then deactivate the old one. Attendance stays on the old account.

**The only admin lost their phone:** make a second admin from the server, then follow the steps
above. Keep two admins at all times so this never comes up.

```
docker compose run --rm worker node dist/cli/admin-create.js --phone <number> --name "<full name>"
```

## 2. Something is broken

Write down the time first (UK). It finds the matching lines in the logs and in Sentry.

**Look:**

```
docker compose ps
curl -sS https://<API_DOMAIN>/health
docker compose exec api node -e "fetch('http://localhost:3000/ready').then(async r => console.log(r.status, await r.text()))"
docker compose logs --since 30m api worker | tail -200
df -h / && free -h
```

| What you see | Likely cause | Do |
| --- | --- | --- |
| `/health` doesn't answer | API stopped, or the server is down | `docker compose up -d`. Server unreachable: OVHcloud → the VPS → *Reboot* |
| `/health` fine, `/ready` fails | Database or Redis | Neon status page and the project's compute limit (§5); `docker compose logs redis` |
| Started after a deploy | The new version | GitHub → *Actions* → *Deploy* → run again with the previous commit. Database changes stay compatible with one version back |
| No sign-in texts arrive | Twilio balance, or the country is blocked | Twilio → *Monitor* → *Logs*. The app says "Couldn't send" (503) |
| "Too many requests" for a whole room | Many first sign-ins on one Wi-Fi | [RATE_LIMITING.md §7](RATE_LIMITING.md). Ask people to use mobile data for the first sign-in |
| Class opens but no sound or picture | Video server | `https://<VIDEO_DOMAIN>/` must show `OK`. On that server: `cd /opt/musa-video && docker compose ps` and `docker compose logs --since 30m`. Both servers must have the same `LIVEKIT_API_KEY` and secret |
| One person has no sound or picture, others do | Their network | Ask them to switch between Wi-Fi and mobile data, and to turn any VPN off |
| Attendance stays empty after a class | The video server can't reach the API | On the video server: `docker compose logs livekit \| grep webhook`. `API_DOMAIN` there must be the API's address. Missing times can be added by hand in the app |
| Reminders don't arrive | Worker stopped, or Firebase | `docker compose ps worker`; `docker compose up -d worker` |
| Disk full | Old images | `docker image prune -a --filter until=168h` |

**Tell people** if a class is affected: admin app → *Announcements*. If the app itself is down, use
the school's usual WhatsApp or phone. Say what is wrong, what to do now, and when you'll update.

**Afterwards**, within two days, write down: when it started and ended, who was affected, the
cause, what fixed it, and one change that stops it happening again.

## 3. Personal data may have leaked

Examples: a key was published, someone saw another person's details, a laptop with access was
stolen, a provider reports a breach.

**The clock: the ICO must be told within 72 hours of you becoming aware**, unless a risk to people is
unlikely. Being unsure is not a reason to wait; a first report can be updated.

1. **Stop it.** Leaked key → §4. A person's account misused → suspend it. Not sure how they got in →
   sign everyone out (§4.1).
2. **Keep the evidence.** Don't delete anything. Save the logs before they roll over:
   `docker compose logs --no-color --timestamps > ~/incident-$(date +%F).log`
   (copy it off the server, keep it private, delete it when the incident closes).
3. **Work out who and what.** Admin app → *Activity log* shows every admin action. Which people, which
   details, since when?
4. **Decide, with the data controller (the school's owner):** report to the ICO
   ([ico.org.uk/for-organisations/report-a-breach](https://ico.org.uk/for-organisations/report-a-breach/)),
   and tell the people affected directly if the risk to them is high.
5. **Record it** even if you don't report it: what happened, the effect, what you did, and why you did
   or didn't report. UK GDPR requires this record.

## 4. Changing keys

Change a key **at once** if it leaked, and when someone with server access leaves. Otherwise once a
year is enough. Do it outside class hours.

Make a new secret with `openssl rand -hex 32`. Staging and production never share one.

| Key in `.env` | What people notice | Steps |
| --- | --- | --- |
| `ACCESS_TOKEN_SECRET` | **Everyone is signed out** | §4.1 |
| `REFRESH_TOKEN_HASH_SECRET` | **Everyone is signed out** | §4.1 |
| `OTP_HASH_SECRET` | Codes texted in the last 5 minutes stop working | Edit, `docker compose up -d` |
| `IDENTIFIER_HASH_SECRET` | Nothing. Counters for repeated attempts start again, and codes being typed may need re-sending | Edit, `docker compose up -d` |
| `JOIN_CODE_HASH_SECRET` | **Every class code and link stops working.** Hosts make a new one on each class page | Edit, `docker compose up -d`, then tell instructors |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | A live class can't be joined or controlled until done | Not during a class. Make new ones, put the same two in `.env` on **both** servers, `docker compose up -d` on the video server, then on the app server |
| `TWILIO_AUTH_TOKEN` | Nothing | Twilio → *Account* → *API keys & tokens* → make a **secondary** token → edit → up → promote it |
| `FCM_SERVICE_ACCOUNT_JSON` | Nothing | Firebase → *Service accounts* → new key → edit → up → delete the old key in Google Cloud |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Nothing | Cloudflare → *R2 API tokens* → new token → edit → up → `docker compose run --rm worker node dist/cli/backup.js run` must work → delete the old token |
| `DATABASE_URL`, `DIRECT_URL` | The app is down for about a minute | Neon → *Roles* → *Reset password* (the old one stops at once) → edit both → up |
| `SSH_PRIVATE_KEY` (GitHub) | Nothing | New key pair → add the public half to `~deploy/.ssh/authorized_keys` → update the GitHub secret → deploy once → remove the old line |
| Android upload key | Nothing | Play Console → *App integrity* → request an upload key reset |

After any change: `docker compose ps` is healthy, `/health` answers, and one real sign-in works.

### 4.1 Sign everyone out

Needed with either of the first two keys. Their phones sign out by themselves, but the server still
counts them as signed in, so **without step 3 nobody can sign back in** ("Already signed in
elsewhere"). Every return costs one text message.

1. Edit the key in `.env`.
2. `docker compose up -d`
3. End every session:
   ```
   docker compose run --rm worker sh -c 'psql "$DIRECT_URL" -c "UPDATE sessions SET revoked_at = now(), revocation_reason = '"'ADMIN_REVOKED'"' WHERE revoked_at IS NULL"'
   ```
4. Sign in once yourself, and tell people: "You'll need to sign in again. Nothing is lost."

The same command alone (step 3) signs everyone out without changing a key.

## 5. Outgrowing a free plan

Moving never needs new code: each service is a setting. Watch these monthly.

| Service | Free limit | Warning sign | Move |
| --- | --- | --- | --- |
| **Neon** | 100 compute-hours a month and 1 GB per project | The worker's weekly warning at 70% (email from Sentry) | Upgrade in the Neon console: no change here. Expected to be tight: see [CAPACITY.md §4](CAPACITY.md#4-free-plans) |
| **App server** (VPS-2, paid) | Its size | Memory over 80%, or `/health` slow | A bigger OVHcloud plan: the account can upgrade in place. To move instead, follow [DEPLOYMENT_RUNBOOK.md §6–8](DEPLOYMENT_RUNBOOK.md) on the new one, copy `.env`, then point DNS at it. Stop the old **worker** first so jobs don't run twice |
| **Video server** (VPS-3, paid) | Its size | Over 70% of its processors in a class, or students reporting breaks | A bigger plan, and repeat the load test (runbook §13.2) |
| **Cloudflare R2** | 10 GB | Dashboard | Charged per GB beyond it; nothing to do |
| **Sentry** | 5,000 errors a month | Errors stop arriving | Fix the noisy error first |

## 6. Restoring the database

**Practise** (every 3 months): [DEPLOYMENT_RUNBOOK.md §10](DEPLOYMENT_RUNBOOK.md). Record it here.

**For real:**

1. Mistake made in the last few hours? Neon's own point-in-time restore is quicker and loses less:
   Neon → *Branches* → *Restore*. Check the history window your plan allows.
2. Otherwise stop the app, and back up what is there, however damaged:
   ```
   docker compose stop api worker
   docker compose run --rm worker node dist/cli/backup.js run
   docker compose run --rm worker node dist/cli/backup.js list
   ```
3. Restore the backup **before** the one you just made (name it: `latest` is now the damaged one):
   ```
   read -rs RESTORE_DATABASE_URL && export RESTORE_DATABASE_URL
   docker compose run --rm -e RESTORE_DATABASE_URL worker node dist/cli/backup.js restore --key <key> --overwrite-live --confirm <database name>
   ```
4. `docker compose run --rm migrate`, then `docker compose up -d`.
5. **Erase again anyone who deleted their account since that backup.** They are back in the restored
   data. The damaged copy from step 2 has the list: activity log entries named `account.erased`.
6. Everything since the backup (up to a day) is lost: tell the instructors which classes to check.

| Date | Where | Backup used | Took | Result |
| --- | --- | --- | --- | --- |
| 2026-12-15 | Development PC, local database and storage | Made for the drill | Backup 6 s, restore 7 s | Every table's row count, 83 indexes, 215 constraints and both protective triggers identical. The tool refused to overwrite the live database |
| | **Staging server: still to do** | | | |

## 7. Making everyone update the app

Most updates don't need this: phones install them from the store by themselves. Use it when an old
version would break (the server changed in a way it can't handle) or isn't safe.

1. Release the new version in the store and wait until **everyone** can download it: on Android the
   rollout is at 100%, on iPhone it is *Ready for Distribution* and not a phased release. Check
   with a phone that has the old version: its store page shows *Update*.
2. Note the new version's build number: the number after `+` in `pubspec.yaml` (`1.1.0+7` → 7).
3. In `/opt/musa/.env`, set the number for that platform, and the store pages if they are empty:
   ```
   ANDROID_MIN_BUILD=7
   ANDROID_UPDATE_URL=https://play.google.com/store/apps/details?id=com.musadrivingtheory.musa_theory
   ```
   iPhones have their own: `IOS_MIN_BUILD`, `IOS_UPDATE_URL`.
4. `docker compose up -d`, then check the answer: `curl https://<API_DOMAIN>/api/v1/app/versions`
5. Open the old version: it shows only "Update the app", and the button opens the store.

People see it the next time they open the app. Someone in a class sees it after they leave. The app
lets people in if it can't reach the server, so an outage never locks anyone out.

**Set it too high by mistake?** Everyone is locked out, even with the newest version. Put the old
number back, run `docker compose up -d`, and the app opens normally the next time it is opened.
