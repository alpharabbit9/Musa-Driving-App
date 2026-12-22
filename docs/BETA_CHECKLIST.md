# Beta checklist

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
- [ ] The restore test (DEPLOYMENT_RUNBOOK §10) has been done on this server and dated in RUNBOOKS §6.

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
| 2.1 | Admin creates a group, enrols the student, assigns an instructor | Student sees the group; instructor sees it on their Home | | | | | |
| 2.2 | Instructor schedules a class 20 minutes ahead | Student gets a "class scheduled" notification; times shown in UK time | | | | | |
| 2.3 | Wait for the 15-minute reminder | One reminder push (not two); tapping it opens the class | | | | | |
| 2.3a | Start an instant class with the student's app closed, then again with it open | Closed: a dark road card with "Live now" and a running timer; **Join** opens the code screen. Open: the same card slides in at the top | | | | | |
| 2.4 | Instructor reschedules, then cancels another class | "Moved" and "cancelled" pushes; old reminder doesn't fire | | | | | |
| 2.5 | Phone set to Bangladesh time | Class times are still shown in UK time, as designed | | | | | |

## 3. Getting into a class

| # | Step | Expected | A1 | A2 | i1 | i2 | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 3.1 | Instructor starts the class and reads the code | Code shown to the host only | | | | | |
| 3.2 | Student in the group enters the right code | Camera preview, then the class room | | | | | |
| 3.3 | Wrong code 5 times | Locked out for that class, with a clear message | | | | | |
| 3.4 | Student not in the group tries | Refused with "code is wrong" wording | | | | | |
| 3.5 | Instructor: *Share link and code* → WhatsApp | One message with the class, its time, a link and the code | | | | | |
| 3.6 | Tap the link on a phone **with** the app | The app opens at that class (iPhone: needs the Apple account, until then the website) | | | | | |
| 3.7 | Tap it on a phone or computer **without** the app | The website; after signing in, the camera check, then the class | | | | | |
| 3.8 | Same link, number the school doesn't know | Asks for a name, then "Waiting for approval". Approve, sign in again: the class opens | | | | | |
| 3.9 | As a **student**, sign in on the website while signed in on the app | Refused: "You're signed in on the app" | | | | | |
| 3.10 | As a **student**, close the website, wait 30 minutes, sign in on the app | Signs in | | | | | |
| 3.11 | As an **instructor** or **admin**, sign in on the website while signed in on the app | Both stay signed in | | | | | |
| 3.12 | As an **admin**, open `/admin` on a computer: approve a student, schedule a class, enter it and leave | Each works; leaving returns to the class's page | | | | | |
| 3.13 | As a **student** and as an **instructor**, open `/admin` | Sent to the join page | | | | | |
| 3.11 | Instructor on a laptop: start the class, share slides, end it | Students see the slides; everyone sees "The class has finished" | | | | | |

## 4. Profile, privacy and admin data tools

| # | Step | Expected | A1 | A2 | i1 | i2 | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 4.1 | Profile → add photo from camera | Camera permission prompt; photo appears; "Photo updated" | | | | | |
| 4.1a | With a photo added, open the app as someone else in the group: group page, class page (host), attendance, and the live class with the camera off | The photo shows in each place; people without one show initials | | | | | |
| 4.2 | Change photo from library, then remove it | Initials come back; "Photo removed" | | | | | |
| 4.3 | Photo taken with location on | Download it from the staging files bucket (R2 dashboard → `profile-photos/…`) and open it in an EXIF viewer: no GPS | | | | | |
| 4.4 | Settings → Privacy notice | Opens; Back returns to Settings | | | | | |
| 4.5 | Admin → user → Export data | Share sheet with `musa-data-<id>-<date>.json`; contents are that person's data only | | | | | |
| 4.6 | A test student: Settings → Delete account | Asked first; then the sign-in screen says it's deleted. Admin sees no name or number; their past attendance stays. The number can register again and waits for approval | | | | | |
| 4.7 | Admin → deactivate a test user → Erase personal data | Confirmation; the user shows "Personal data erased", with no name, number or photo; the number can register again as a new account | | | | | |
| 4.8 | Admin → Platform settings → Data retention | Values save; out-of-range numbers are refused | | | | | |

## 5. Live class

Two phones in different places at least, one hosting. Repeat with an iPhone on each side.

| # | Step | Expected | A1 | A2 | i1 | i2 | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 5.1 | Both join; talk and show cameras, both ways | Clear sound and picture, no echo | | | | | |
| 5.2 | Host shares the screen (Android) | Readable on the student's phone; a notification shows while sharing; it stops when stopped | | | | | |
| 5.3 | Chat, flip camera, speaker, Bluetooth headset | Each works; unplugging the headset keeps the sound | | | | | |
| 5.4 | Student locks the phone for 2 minutes | Keeps hearing the class | | | | | |
| 5.5 | Student **speaks** with the app in the background | Note whether others still hear them (may go silent on Android) | | | | | |
| 5.6 | Switch from Wi-Fi to mobile data; take a phone call | "Reconnecting", then back by itself | | | | | |
| 5.7 | Host mutes, blocks the mic, removes, blocks, lets back in, locks | The student is told each time; a blocked person can't get back in | | | | | |
| 5.8 | Host ends the class | Everyone is out, with a clear message | | | | | |
| 5.9 | Attendance a few minutes later | Times match what you saw, within about 20 seconds | | | | | |
| 5.10 | Host corrects a time, with a reason | New result; the change is in the admin's activity log | | | | | |
| 5.11 | One hour on mobile data | Note battery used, data used and heat | | | | | |
| 5.12 | Suspend a student who is in a class | They are out of the class and the app at once | | | | | |

## 6. Accessibility

With TalkBack on an Android phone and VoiceOver on an iPhone, eyes closed if you can:

- [ ] Sign in, open a class, join, turn the microphone on, leave.
- [ ] Every button says what it does and works with a double tap.
- [ ] Largest text size: nothing cut off on Home, a class page and in a class.
- [ ] "Reduce motion" on: screens change without sliding.

## 7. Resilience

| # | Step | Expected | A1 | A2 | i1 | i2 | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 7.1 | Airplane mode mid-session, then back | Friendly error, retry works; still signed in | | | | | |
| 7.2 | Kill and reopen the app | Opens signed in, on Home | | | | | |
| 7.3 | Sign in on a second phone with the same number | Blocked by the one-device rule until the admin ends the first session | | | | | |
| 7.4 | 200% text size, dark mode | Nothing cut off; readable contrast | | | | | |
| 7.5 | Deploy a new staging build while a phone is open | App keeps working after the deploy | | | | | |

## 8. Operations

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
