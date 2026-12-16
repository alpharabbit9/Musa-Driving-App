# LiveKit feasibility spike (Phase 9)

**Status: built and tested as far as a computer without phones can go. The device results and the
budget decision are still open.** Read §1 first: it separates what was measured from what is still
a question.

Plan: [plan.md](../plan.md) Phase 9. Related: [ADR-003](decisions/ADR-003-livekit.md),
[ADR-010](decisions/ADR-010-video-hosting.md) (proposed), [REALTIME_ARCHITECTURE.md](REALTIME_ARCHITECTURE.md).

---

## 1. Where things stand

| Phase 9 item | Result |
| --- | --- |
| `livekit-server --dev` in `docker-compose.yml` | **Done.** `pnpm db:up` starts it (LiveKit 1.13.11, `ws://localhost:7880`). |
| `livekit_client` in Flutter, `livekit-server-sdk` in the API | **Done.** `livekit_client` 2.15.0, `livekit-server-sdk` 2.20.2. The debug APK builds (§3). |
| Throwaway screen: connect, publish camera + mic, subscribe | **Written, compiles, analyser clean. Not yet run on a phone.** |
| Screen share on Android | **Wired (foreground service, permissions, permission order). Not yet run on a phone.** |
| Screen share on iOS | **Files prepared, not part of the Xcode project.** Needs a Mac and the Apple account (§5). |
| Adaptive stream / simulcast / instructor layout with 10+ participants | **Server side measured with the LiveKit CLI (§4). Phone-side layout is written, not yet seen with real tracks.** |
| Receive and verify a signed webhook | **Done and tested, including against the real LiveKit server (§6).** |
| Results write-up | This file. Per-device tables in §5 are blank until someone runs them. |
| Video budget decision with the client | **Not decided.** Numbers and a proposal are in §8 and ADR-010. It needs the client's class sizes and a bandwidth check on real phones. |

**Exit criteria** (plan.md): *screen share works from a real Android phone and a real iPhone/iPad
to another device, and the video hosting choice is approved.* **Neither is met yet.** Phase 10
must not start until both are (plan.md §6). If iOS screen share fails, stop and decide with the
owner before Phase 10.

---

## 2. Running it locally

1. **Start the services.** From the repository root:
   ```powershell
   pnpm db:up
   ```
   This starts PostgreSQL, Redis, storage and LiveKit. For a **real phone**, tell LiveKit your
   computer's Wi-Fi address first (`ipconfig` → IPv4), or media will be sent to the wrong place:
   ```powershell
   $env:LIVEKIT_NODE_IP = "192.168.1.50"   # your address
   docker compose up -d livekit
   ```
   Allow ports **7880/tcp, 7881/tcp, 7882/udp** through the Windows firewall for private networks.
2. **Turn the spike on in the API.** In `apps/api/.env` add the `LIVEKIT_*` lines from
   `apps/api/.env.example` (see [ENVIRONMENT.md](ENVIRONMENT.md) §1.4). With a real phone set
   `LIVEKIT_URL=ws://<your LAN IP>:7880`. Then `pnpm dev`. The API refuses to start if the
   spike is on in production.
3. **Run the app** (a dev build, so the gallery is there) with `API_BASE_URL` pointing at the same
   LAN address, then open the gallery (dev builds) → the **video** icon in the top bar → *Connect*.
   Sign in as an instructor or admin to get the *Share screen* button (students don't see it).
4. **A second participant.** Use a second phone signed in as another account (one device per
   account: plan.md D4), or fill the room with simulated people (§4).

Everything here is dev-only: the token route and the webhook list answer `404` unless
`LIVEKIT_SPIKE_ENABLED=true`, and the local LiveKit key is a placeholder.

---

## 3. What was built

**API** (`apps/api`)
- `src/infrastructure/livekit/livekit.ts`: token creation and the webhook verifier.
- `src/modules/livekit-spike/livekit-spike.routes.ts`:
  - `POST /api/v1/dev/livekit/token` (signed-in, active, full session). The **server** picks the
    room (`musa-spike`), the identity (`user:<id>`) and the role from the account's roles:
    instructors and admins may publish camera, microphone and screen share; students camera and
    microphone only. Nobody gets room-admin rights. The token lasts 10 minutes. A `role`, `room` or
    `identity` in the request is ignored (tested).
  - `GET /api/v1/dev/livekit/webhooks` (admin): the last 200 verified events, without names.
    Since Phase 11 these are the receipts stored in `attendance_events`.
  - `POST /api/v1/webhooks/livekit`: the signed webhook receiver (§6). Since Phase 11 it is the
    attendance receiver, mounted whenever LiveKit is configured (not only for the spike).
- New settings: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_SPIKE_ENABLED`.

**Mobile** (`apps/mobile`)
- `lib/features/dev/livekit_spike/` (**deleted in Phase 10**, replaced by
  `lib/features/meetings/room/`; the Android permissions below moved to the main manifest):
  the throwaway screen and its token call. Options:
  `adaptiveStream: true`, `dynacast: true`, simulcast publishing, a 540p camera, 1080p/15 fps screen
  share. Layout: the shared screen (or the first person with video) large, everyone else in a
  small strip, as the instructor-focused room will be. A summary card shows who is in the room,
  your connection quality and the resolution and frame rate actually being decoded.
- Android: camera, microphone, Bluetooth and the two foreground-service permissions, and a
  `mediaProjection` foreground service (from the `flutter_background` package, as LiveKit's guide
  does), in the **debug and profile** manifests only. Two things still reach release builds
  through the plugin's own manifest: the ordinary `WAKE_LOCK` and `FOREGROUND_SERVICE` permissions.
  Its battery-optimisation permission (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, restricted by Google
  Play) is **removed** in the main manifest; confirmed in the merged debug manifest. The release
  merge could not be run offline here, so confirm it on the first release build.
  The screen asks for capture permission first, then starts the service, then shares (the order
  Android 14 requires).
- Android debug builds now allow plain `ws://`/`http://` to any address, so a phone can reach your
  computer on the LAN (debug network config only; release builds keep HTTPS/WSS only).
- iOS: camera and microphone usage text in `Info.plist` (final wording is a Phase 12 job); the
  broadcast-extension files in `ios/BroadcastExtension/` (§5).

**Infrastructure**
- `docker-compose.yml`: `livekit` service; `infra/docker/livekit/livekit.yaml` is
  `livekit-server --dev` written out (development logging, a fixed local key, the webhook URL to the
  local API, one TCP and one UDP media port so Docker Desktop can publish them).

**Tests**
- Unit (`tests/unit/livekit.test.ts`, 15): grants for student and host, token lifetime, signed
  event accepted, missing/forged/tampered signature, stale and future-dated event, duplicate
  handling, settings rules (off by default, complete when on, refused in production).
- Integration (`tests/integration/livekit-spike.test.ts`, 10): the token route's scope and the
  ignored client flags, admin-only list, signed event accepted and shown, duplicate acknowledged
  once, bad signature → `401` + security event, unsigned and stale → `401`, route absent when off.

---

## 4. Server-side measurements (LiveKit CLI)

Tool: `lk perf load-test` (LiveKit CLI 3.0.0, the Docker image `livekit/livekit-cli`) against the
local server (LiveKit 1.13.11) in Docker Desktop on the development PC (12 logical CPUs, 8 GB given
to Docker). Commands:

```powershell
docker run --rm --network musa_default livekit/livekit-cli:latest perf load-test `
  --url ws://livekit:7880 --api-key devkey --api-secret musa_local_only_livekit_secret_0123456789 `
  --room spikeA --video-publishers 1 --audio-publishers 0 --subscribers 10 `
  --layout speaker --simulate-speakers --num-per-second 5 --duration 40s
```

| Run | Publishers | Subscribers | Result | Server CPU while running |
| --- | --- | --- | --- | --- |
| A | 1 video (simulcast) | 10 | 10/10 subscribed, **0% packet loss**, **1.3 Mbps** received per subscriber (13.3 Mbps in total) | ~15–26% of one core |
| C | 1 video + 5 audio | 50 | 300/300 tracks subscribed, 0 errors, **7.3% packet loss**, average 165 kbps each | ~210–220% of one core |
| B | 1 video + 5 audio | 100 | 600/600 tracks subscribed, 0 errors, **10.9% packet loss**, average 45 kbps each | ~220–480% of one core |

**What this does show:** the server accepts a simulcast video publisher plus audio publishers and
delivers every track to every subscriber, with no errors, up to 100 subscribers; with ten
subscribers and one video it is loss-free and a full-size 720p-class stream costs about **1.3 Mbps
per viewer**. The webhooks arrived while this ran (§6).

**What it does not show, and why the loss figures must not be quoted as capacity:**
- The load generator, the server, Docker's virtual network and the API all ran on one Windows
  laptop. LiveKit's own guidance is to run load from separate machines. The packet loss in runs
  B and C is most likely this test setup (run A, with fewer streams, had none), but that is an
  **assumption, not a finding**: nothing here proves where the loss came from.
- The CLI's "subscribers" don't use the app's adaptive-stream behaviour, so the per-viewer
  bandwidth in B and C reflects congestion and layer switching rather than what a phone will use.
- There was no network impairment, no mobile CPU and no Bangladesh-to-London path.

**Still to measure** (needs the phones, or separate machines): the decoded resolution and frame rate
on the phones' summary card with 10+ people in the room (the screen shows it), a screen share's
real bitrate (text slides at 15 fps are far cheaper than motion), and one proper load test from a
second machine, which is a Phase 12 task in any case. LiveKit's published figure for comparison:
one 16-core server held a 150-publisher/150-subscriber 720p meeting at 85% CPU
(<https://docs.livekit.io/transport/self-hosting/benchmark.md>).

---

## 5. Per platform

### 5.1 What the packages require (read from the packages, not tested here)

| | Requirement |
| --- | --- |
| Android | `livekit_client` 2.15.0 and `flutter_webrtc` 1.7.0 both build for `minSdk` 21 (their `build.gradle`); the app's own `minSdk` is Flutter's default (see §5.4). Screen share needs a **media-projection foreground service**: the packages don't start one, so the app does. Android 14+ also needs the `FOREGROUND_SERVICE_MEDIA_PROJECTION` permission and the capture consent to come *before* the service starts. |
| iOS | LiveKit's docs say a minimum of iOS 12.1; screen capture of **other apps** needs a Broadcast Upload Extension and an App Group and iOS 14+. The app's deployment target is already 15.0. In-app capture (only the app's own screen) works without the extension but is useless for sharing slides from another app. |
| Both | Camera and microphone permission strings; Bluetooth permission for headsets on Android 12+. |

### 5.2 iOS broadcast extension

`apps/mobile/ios/BroadcastExtension/` holds LiveKit's sample extension (five Swift files and a
plist) with only the App Group and log names changed, plus a step-by-step `README.md`. It is **not
in the Xcode project**: adding a target means editing the project in Xcode on a Mac, and the Apple
Developer account is needed for the App Group and provisioning. The Dart side already asks for it
(`useiOSBroadcastExtension: true`). Nothing iOS-specific has been built or run.

### 5.3 Device results (fill in when run)

Use the `LiveKit spike` screen; note the time (UK) of each attempt.

| Check | Android phone A | Android phone B | iPhone | iPad / tablet |
| --- | --- | --- | --- | --- |
| Model, OS version | | | | |
| Connects and shows others | | | | |
| Camera + mic publish; heard/seen by another device | | | | |
| Screen share starts (consent → service → track) | | | | |
| Another device sees the shared screen, readable text | | | | |
| Share continues when the app is in the background | | | | |
| Share stops cleanly; notification disappears (Android) | | | | |
| Decoded video with 10+ in the room (resolution @ fps) | | | | |
| Airplane-mode toggle → reconnects | | | | |
| Notes / failures | | | | |

### 5.4 Minimum OS versions (to be confirmed by the table above)

- **Android:** `minSdk` **24** (Android 7.0), read from the merged manifest of the debug build, so
  the SDK's own minimum of 21 doesn't lower it. The screen-share service and the foreground-service
  permissions are in that merged manifest. Behaviour on Android 14+ (consent before service) is
  coded but unconfirmed on a device.
- **iOS:** 15.0 (the project's target). Screen share via the extension needs 14+, so 15.0 is enough.

---

## 6. Webhooks

`POST /api/v1/webhooks/livekit` verifies each request before doing anything (REALTIME_ARCHITECTURE §6):

1. The body is read **raw**: LiveKit signs the exact bytes. Its content type is
   `application/webhook+json`, which the JSON parser ignores, so the bytes stay untouched.
2. The `Authorization` header is a JWT signed with the API secret that carries the body's SHA-256.
   The SDK's `WebhookReceiver` checks both. A missing header, a forged signature or a changed body
   → `401`.
3. **Freshness:** an event dated more than 5 minutes from now is refused, so a captured request
   can't be replayed later.
4. **Duplicates:** the event id is remembered; a repeat is acknowledged with `200` (so LiveKit
   doesn't retry) and not recorded twice.
5. A bad signature writes a `webhook.signature_invalid` security event (source address hashed).
   Missing or stale ones are logged only, so a scanner can't fill the database.

**Tested against the real server:** with the API and LiveKit running locally, a 12-second load
test produced 13 signed events (`room_started`, `participant_joined/left`, `track_published/
unpublished`), all verified, none rejected, and the admin list showed them.

**For Phase 11:** the inbox is in memory and the handler only records. The persistent receipt
table, transactional attendance intervals, out-of-order safety and reconciliation are Phase 11.
Note that LiveKit's `createdAt` is in whole seconds, and the check uses the API's clock, so the API
server's clock must be correct (the Ubuntu VM keeps time automatically).

---

## 7. Findings and risks to carry into Phase 10

1. **Nothing starts the Android foreground service for us.** The spike uses `flutter_background`,
   whose own manifest adds a battery-optimisation permission to every build (Google Play restricts
   it). The spike never asks for it and strips it in the main manifest (found while checking the
   merged manifest: it would otherwise have shipped). Phase 10 should either keep it with that option off or write a small
   purpose-built service. Decide before the Play listing (Phase 12 foreground-service declaration).
2. **Two plugins warn about Gradle's Kotlin plugin** (`flutter_background`, `flutter_webrtc`):
   Flutter says future versions will refuse them. Not a problem today; check at each Flutter upgrade.
3. **One device per account (D4)** means testing with two phones needs two accounts. The seeded
   dev accounts cover it.
4. **Bandwidth, not minutes, is the number to watch** for paid hosting (§8).
5. **The spike's room is one fixed room for everyone.** Phase 10 must derive the room from the
   meeting and run the Phase 6 eligibility checks first.
6. **Debug builds allow cleartext** to any address for LAN testing. Release builds are unchanged
   (HTTPS/WSS only), which is also what LiveKit Cloud needs.

---

## 8. Video budget: options for the client

**Inputs.** The plan's figure: one 150-student hour is about **9,000 participant-minutes**.
Prices below are LiveKit Cloud's public pricing as read on 2026-12-10 (USD; the Ship and Scale prices are
"starting at"; **check <https://livekit.com/pricing> before deciding**).

| Plan | Price | Included | Over the limit | Concurrent |
| --- | --- | --- | --- | --- |
| Build (free) | $0 | 5,000 min, 50 GB | Stops (hard cap) | 100 |
| Ship | from $50/mo | 150,000 min, 250 GB | $0.0005/min, $0.12/GB | 1,000 |
| Scale | from $500/mo | 1.5M min, 3 TB | $0.0004/min, $0.10/GB | 5,000 |

**The free plan can't work**, on two counts: 5,000 minutes is about half of one 150-student hour,
and 100 concurrent connections is below one 150-student class.

**On Ship, bandwidth decides the bill, not minutes.** 150,000 minutes covers 16.7 class hours of
150 students, but 250 GB covers only a few. The download volume per student-hour depends on the
average video each student receives:

| Average received per student | GB per student-hour | GB per 150-student class hour | Class hours covered by 250 GB |
| --- | --- | --- | --- |
| 0.3 Mbps (slides/screen share, small instructor tile) | 0.135 | 20 | 12 |
| 0.6 Mbps | 0.27 | 41 | 6 |
| 1.3 Mbps (full 720p instructor stream, **measured in run A**) | 0.585 | 88 | 2.8 |

Estimated Ship cost per month (150 students per class; arithmetic, not a quote; USD):

| Class hours per month | at 0.3 Mbps | at 0.6 Mbps | at 1.3 Mbps |
| --- | --- | --- | --- |
| 4 | $50 | $50 | $62 |
| 10 | $50 | $69 | $125 |
| 20 | $84 | $132 | $246 |
| 40 | $222 | $319 | $546 |

**The inputs that decide it** (not known yet): how many 150-student class hours a month the
client plans, and the real average video bitrate per student (the phone test in §5.3 and the
decoded-resolution card give this). Screen-share-heavy teaching with a small instructor tile is
the cheap end; a full-size camera stream to everyone is the expensive end. Audio is a few
kbit/s per speaker and doesn't move these numbers.

**Options**

| | LiveKit Cloud (Ship) | Self-hosted LiveKit on a London server |
| --- | --- | --- |
| Cost | $50+ and rising with use (table above) | A server. The Oracle Always Free VM may include a large free outbound allowance (**not checked here: confirm on Oracle's pricing page**), but it is the same VM that runs the API (plan.md §3.2); a dedicated paid VM is the safer choice |
| Capacity | Managed, scales, 99.99% uptime stated | One server's CPU and network; LiveKit's benchmark held a 150 + 150 meeting on a 16-core machine at 85% CPU, but we have not tested our profile |
| Work | None | TLS, UDP/TCP ports, TURN, upgrades, monitoring and an on-call person |
| Risk | Overage surprises if classes grow | Free VMs can be reclaimed if idle; an outage during a class is ours to fix |

**Proposal (for the client to approve; not decided):** start Phase 10 on **LiveKit Cloud Ship**
with a spending alert, because it removes the operations work during the riskiest build phase and
the likely cost at the school's size is modest. Re-evaluate self-hosting with real usage after
the beta if the monthly bill passes roughly the cost of a dedicated London server. Move to Scale
only if monthly usage nears the Ship allowances for several months. This needs the client's
class-hours-per-month figure to confirm.

---

## 9. Open items

- Run §5.3 on at least one Android phone and one iPhone/iPad; record the results here.
- Add the iOS extension in Xcode (§5.2) and test iOS screen share. **If it fails, stop and talk to
  the owner before Phase 10.**
- Get the client's classes-per-month and approve or change the hosting choice
  ([ADR-010](decisions/ADR-010-video-hosting.md)).
- A real load test from a second machine with a realistic profile (Phase 12).
