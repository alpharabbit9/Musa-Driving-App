# Store release

Everything to paste into App Store Connect and Google Play. Answers match what the app does
on 15 December 2026, and the permissions of a real release build. Store forms change: check each
question as you go.

**Nothing is published yet, and no store account exists.** Build steps: [DEPLOYMENT_RUNBOOK.md §11](DEPLOYMENT_RUNBOOK.md).

## 1. Before the first upload

| | Why | Who |
| --- | --- | --- |
| ✅ **App name:** Musa Driving Theory Training Center, as on the icon (§3 for the stores' 30-character limit) | Shown everywhere | Decided 2026-12-16 |
| ☐ **App ID.** `com.musadrivingtheory.musa_theory` (Android), `com.musadrivingtheory.musaTheory` (iPhone) | **Can never change** after the first upload | Owner |
| ☐ **Accounts in the business's name.** Apple $99 a year, Google $25 once. Both ask for a free D-U-N-S number | A *personal* Google account must first run a test with 12 people for 14 days | Owner |
| ☐ **A way for reviewers to sign in** (§2) | Without one, both stores reject the app | Owner decides, then we build |
| ☐ Privacy notice filled in and online | Both ask for the link | Owner ([UK_GDPR.md §5](UK_GDPR.md#5-before-launch)) |
| ☐ Support email and website | Shown in the listing | Owner |
| ☐ Real-phone checks passed ([BETA_CHECKLIST.md](BETA_CHECKLIST.md)) | | Testers |
| ☐ Upload key made and **backed up** ([ENVIRONMENT.md §5](ENVIRONMENT.md)) | Signs Android uploads | Owner |
| ✅ Icon and launch screen, light and dark | | Done |
| ✅ Account deletion in the app and on the web page | Both stores require it | Done |
| ✅ Android release build works (95 MB upload; phones download less) | | Done |

## 2. Decision: how store reviewers sign in

Reviewers must get in without help, but our sign-in needs a texted code and an admin's approval.

| | How | Risk |
| --- | --- | --- |
| **A. A review account (recommended)** | One number from the range Ofcom reserves for fiction, with a fixed code, switched on by a server setting only while an app is in review. It is an ordinary student in a demo group with no real people | A fixed code is a way past the text message. Limited by: one account, student only, off by default, every use logged |
| B. A real phone on your desk | Reviewers are given its number, and you send them the code | Reviews happen at any hour, mostly from the US. Very likely to fail |

Not built: it changes how sign-in is protected, so it needs your yes.

## 3. Listing text (UK English)

**Name** (30 characters at most): `Musa Driving Theory Training`. The full name, Musa Driving Theory Training Center, is 35, so
it goes in the description. Under the icon on phones: `Musa Theory`, as longer names are cut off there.
**Subtitle** (iPhone, 30): `Live driving theory classes`
**Short description** (Android, 80): `Join your live driving theory classes, get reminders and see your attendance.`
**Category:** Education. **Price:** free. **Countries:** United Kingdom (and Bangladesh for testers).
**Keywords** (iPhone, 100): `driving,theory,class,learner,lesson,highway code,hazard,road signs,live,attendance`

**Description**

> The app for students and instructors of Musa Driving Theory Training Center.
>
> For students:
> • Join live classes with video, sound and the instructor's shared screen
> • See your timetable in UK time
> • Get a reminder before each class, and hear at once if it moves
> • Ask questions in the class chat
> • See your attendance
>
> For instructors:
> • Schedule classes for your groups
> • Share your screen and manage who can speak
> • See who came
>
> You need to be a student of the school. Sign in with your mobile number, tell us your name, and the
> school approves your account.
>
> Light and dark mode, large text and screen readers are supported.

Don't add claims about pass rates or the DVSA: the app isn't an official test app.

**Screenshots:** phone size, 4–8 of them: home, class page, joining, attendance, dark mode. Made from sample
data with no real people:

```powershell
cd apps/mobile; $env:SCREENSHOT_DIR = "$PWD\build\store"; flutter test test/goldens/all_screenshots_test.dart
```

Take one of a live class on a real phone, with people who agreed to be shown. Google also needs a
1024 × 500 banner.

## 4. Apple: App Privacy

**Tracking:** No. **All data is used for:** App Functionality only. No advertising or analytics.

| Apple's category | What it is here | Linked to the person |
| --- | --- | --- |
| Contact Info → Name | Account | Yes |
| Contact Info → Phone Number | Sign-in | Yes |
| User Content → Photos or Videos | Optional profile photo | Yes |
| Identifiers → User ID | Account ID | Yes |
| Identifiers → Device ID | Notification token | Yes |
| Usage Data → Product Interaction | Attendance: when they joined and left | Yes |
| Diagnostics → Crash Data, Performance Data | Sentry, personal details removed | No |

Live sound, video and chat are passed on as they happen and not kept, so they are not "collected" under
Apple's rule. If recording is ever added, this changes.

## 5. Google: Data safety

- Collects data: **Yes**. Shares data: **No** (service providers don't count).
- Encrypted in transit: **Yes**. People can ask for deletion: **Yes**.
- Deletion link: `https://<API_DOMAIN>/privacy#delete-account`

| Google's category | Required or optional | Purpose |
| --- | --- | --- |
| Personal info → Name, Phone number, User IDs | Required | App functionality, account management |
| Photos and videos → Photos | Optional | App functionality |
| App activity → Other actions (attendance) | Required | App functionality |
| App info and performance → Crash logs, Diagnostics | Required | App functionality |
| Device or other IDs (notification token) | Required | App functionality |
| Audio → Voice; Photos and videos → Videos; Messages → Other in-app messages | Optional | App functionality. Mark **processed ephemerally** (live class only) |

**Other Play forms:** ads: no. Target age: 18 and over (see [UK_GDPR.md §5](UK_GDPR.md#5-before-launch)).
Content rating: users can talk to each other; no other sensitive content. News, health, finance,
government: no.

## 6. Permissions

Read from the release build. Nothing else is requested; location and contacts are never used.

| Permission | When it's asked | Why |
| --- | --- | --- |
| Camera | First time the camera is turned on, or a photo taken | Live class; profile photo |
| Microphone | First time the microphone is turned on | Speaking in a live class |
| Notifications | After signing in | Reminders and changes |
| Nearby devices (Bluetooth) | Joining a class | Headsets |
| Screen capture | Each time a host shares (the phone asks) | Showing slides |
| Photo library (iPhone) | Choosing a photo | Profile photo |

### Android: foreground service declaration

Play asks about `FOREGROUND_SERVICE_MEDIA_PROJECTION`. Paste:

> Instructors share their phone's screen with students during a live driving theory class they are
> teaching. The instructor taps Share and accepts Android's own capture prompt. The service runs only while
> the screen is being shared, shows a notification ("Sharing your screen with the class"), and stops when
> they tap Share again, leave or end the class. If it were interrupted, students would lose the lesson
> material mid-class.

It also wants a short video: an instructor starting a share, the notification, and stopping it. Film it on
a real phone.

### iPhone: background modes

| Mode | Review note |
| --- | --- |
| `audio` | "Students keep hearing their live class when they lock the phone or open another app. It is used only while they are in a class." |
| `remote-notification` | "Class reminders and changes." |

**Screen sharing from an iPhone isn't in the first version:** it needs a separate extension made in Xcode
on a Mac. The button is hidden on iPhone, so there is nothing to explain to reviewers. When it is
added, the note is: "The broadcast extension sends the instructor's screen to the live class they are
teaching. Nothing is recorded."

**Encryption question:** only standard HTTPS and WebRTC encryption, which is normally exempt. The owner answers it.

## 7. Notes for reviewers (both stores)

> Musa Theory is for students and instructors of a driving theory school. New users sign in with a
> phone number and wait for the school to approve them, so please use the review account below.
>
> Phone number: [review number]   Code: [fixed code]
>
> After signing in: Classes shows the timetable. Open "Review class" and tap Enter class to see the live
> room; it is open all day during review. Profile → Settings → Delete account removes the account.
>
> Live classes are moderated: hosts can mute, block or remove anyone, and only people approved by the
> school can join. Classes are not recorded.

Put the school's contact name, email and phone in the contact boxes.

## 8. Going live

1. Finish [DEPLOYMENT_RUNBOOK.md §14](DEPLOYMENT_RUNBOOK.md) (production).
2. Build with `config/prod.json` and `config/prod.keys.json` (the Google API keys, git-ignored). Version `1.0.0+1`; raise the number after `+` for every upload. Once the app is live, put its two store pages in the server's `ANDROID_UPDATE_URL` and `IOS_UPDATE_URL`, for the update screen ([RUNBOOKS.md §7](RUNBOOKS.md#7-making-everyone-update-the-app)).
3. Google: *Internal testing* → a few days → *Production*, starting at 20% of people.
4. Apple: *TestFlight* → *Submit for review* → choose **release manually**.
5. Install both from the stores and do one sign-in and one real class.
6. Switch the review account off.

**Released before the website (Phase 13)?** Its links and "join with a code" change the app, so the
final tests and a new upload are needed again afterwards.
