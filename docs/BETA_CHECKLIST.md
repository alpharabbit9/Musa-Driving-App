# Beta checklist (Phase 8 exit)

Run on **staging** with real phones before inviting testers, and again on production with the
first real admin. Devices: **2 Android** (one Android 13+, one older) and **2 iPhones** (one on
the latest iOS), used from the **UK** and from **Bangladesh** (a Bangladeshi SIM or a tester
there). Tick each box per device; write problems in the notes column with the time (UK) so they
can be found in Sentry and the logs.

## 0. Before starting

- [ ] Staging deploy is green; `https://<staging-domain>/health` answers.
- [ ] `https://<staging-domain>/privacy` shows the notice, with no `[brackets]` left.
- [ ] A test admin exists (`admin-create.js`), and platform settings have reminder offsets
      (e.g. 15 minutes and 1 day).
- [ ] The uptime monitor and Sentry alerts are on.
- [ ] The restore test (DEPLOYMENT_RUNBOOK §10) has been done and dated.

## 1. Registration and approval

| # | Step | Expected | A1 | A2 | i1 | i2 | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1.1 | Install from Play internal testing / TestFlight | Opens on the phone screen; "Privacy notice" link opens the notice before signing in | | | | | |
| 1.2 | Enter a UK number (+44) | Text arrives within 1 minute, from "MusaTheory" | | | | | |
| 1.3 | Enter a Bangladeshi number (+880) | Text arrives within 1 minute (from a number) | | | | | |
| 1.4 | Wrong code 5 times | Told to request a new code; no crash | | | | | |
| 1.5 | Correct code, enter name | "Waiting for approval" screen | | | | | |
| 1.6 | Allow notifications when asked | Permission prompt once; no second prompt later | | | | | |
| 1.7 | Admin approves (admin phone) | Student gets an "approved" push within a minute | | | | | |
| 1.8 | Student taps "Check status" / reopens | Asked to sign in again, then lands on Home | | | | | |

## 2. Enrolment and scheduling

| # | Step | Expected | A1 | A2 | i1 | i2 | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2.1 | Admin creates a course and group, enrols the student, assigns an instructor | Student sees the group; instructor sees it on their Home | | | | | |
| 2.2 | Instructor schedules a class 20 minutes ahead | Student gets a "class scheduled" notification; times shown in UK time | | | | | |
| 2.3 | Wait for the 15-minute reminder | One reminder push (not two); tapping it opens the class | | | | | |
| 2.4 | Instructor reschedules, then cancels another class | "Moved" and "cancelled" pushes; old reminder doesn't fire | | | | | |
| 2.5 | Phone set to Bangladesh time | Class times are still shown in UK time, as designed | | | | | |

## 3. Join-code eligibility

| # | Step | Expected | A1 | A2 | i1 | i2 | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 3.1 | Instructor starts the class and reads the code | Code shown to the host only | | | | | |
| 3.2 | Enrolled student enters the right code | Told they can join (video arrives in Phase 9/10) | | | | | |
| 3.3 | Wrong code 5 times | Locked out for that class, with a clear message | | | | | |
| 3.4 | Student not in the group tries | Refused with "code is wrong" wording | | | | | |

## 4. Profile, privacy and admin data tools

| # | Step | Expected | A1 | A2 | i1 | i2 | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 4.1 | Profile → add photo from camera | Camera permission prompt; photo appears; "Photo updated" | | | | | |
| 4.2 | Change photo from library, then remove it | Initials come back; "Photo removed" | | | | | |
| 4.3 | Photo taken with location on | Download it from the staging files bucket (R2 dashboard → `profile-photos/…`) and open it in an EXIF viewer: no GPS | | | | | |
| 4.4 | Settings → Privacy notice | Opens; Back returns to Settings | | | | | |
| 4.5 | Admin → user → Export data | Share sheet with `musa-data-<id>-<date>.json`; contents are that person's data only | | | | | |
| 4.6 | Admin → deactivate a test user → Erase personal data | Confirmation; the user shows "Personal data erased", with no name, number or photo; the number can register again as a new account | | | | | |
| 4.7 | Admin → Platform settings → Data retention | Values save; out-of-range numbers are refused | | | | | |

## 5. Resilience

| # | Step | Expected | A1 | A2 | i1 | i2 | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 5.1 | Airplane mode mid-session, then back | Friendly error, retry works; still signed in | | | | | |
| 5.2 | Kill and reopen the app | Opens signed in, on Home | | | | | |
| 5.3 | Sign in on a second phone with the same number | Blocked by the one-device rule until the admin ends the first session | | | | | |
| 5.4 | 200% text size, dark mode | Nothing cut off; readable contrast | | | | | |
| 5.5 | Deploy a new staging build while a phone is open | App keeps working after the deploy | | | | | |

## 6. Operations

- [ ] Sentry: stop Redis on staging for a minute (`docker compose stop redis`, then `start`)
      and check that errors arrive in `musa-api`, with no phone numbers, codes or tokens in them.
- [ ] Next morning: a new backup for staging in R2 under `postgres/staging/…`.
- [ ] Uptime monitor: stop the api container for 10 minutes and get the alert; start it again.
- [ ] `docker compose ps` on the VM: everything healthy after 24 hours.

## Sign-off

| Who | Date | Result |
| --- | --- | --- |
| Product owner | | |
| Tester (UK) | | |
| Tester (Bangladesh) | | |
