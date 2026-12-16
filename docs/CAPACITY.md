# Capacity: what was tested, and what it means

For the owner's sign-off (PRD §12.6). Tested on 15 December 2026.

**In short**

- **The app's own server handles a class of 150.** 150 people signed in, used the app and joined a class
  with no failures, on one laptop.
- **Video for 150 is not proven.** The test PC ran out of power at around 50 people watching. It has to be repeated on
  the real video server before a full class depends on it.
- **The free video plan is too small for any regular classes**, whatever the test says.

## 1. App server

Production build with a 400 MB memory limit, real rate limits on, 200 past classes of history, on a
laptop (Core i5-12450H) that also ran the database and the test itself.

| Test | Requests | Failures | Joined | Typical wait | 95% were faster than |
| --- | --- | --- | --- | --- | --- |
| **A normal class:** sign in over a minute, browse, all join within 20 s | 7,913 | **0** | 150 of 150 | 21 ms | 53 ms (joining: 60 ms) |
| **A rush:** all join within 3 s | 3,237 | **0** | 150 of 150 | 20 ms | 62 ms (joining: 156 ms) |
| **Stress:** everyone opens a new screen every 1–3 s | about 90 a second | 0 | 150 of 150 | – | 1.3 s for lists, 134 ms to join |

Stress is the limit of this laptop, not a target: lists slow down, joining doesn't. Memory stayed
under 300 MB.

**Fixed because of this test:** the proxy sometimes reused a connection the server had just closed,
which would have shown as a rare, random error. And the limit on refreshing sign-ins from one
address was exactly what 150 people on one Wi-Fi use; it is now 2,000 an hour.

**Not covered:** the real server (a smaller, free Arm machine) and the real database over the network.
Repeat against staging before the first big class. The load test only runs against a local
address today, on purpose.

## 2. Video

LiveKit's own load tool, everyone in one class: the host's camera and shared screen, plus five
microphones. Server and simulated phones shared the laptop.

| People watching | Connected | Sound and picture lost | Each person received |
| --- | --- | --- | --- |
| 10 (one camera, one microphone) | all | **0%** | 1.3 Mbps |
| 25 | all | **0.4%** | 1.7 Mbps |
| 50 | all | 8.9% (poor) | 0.35 Mbps |
| 75 | all | 10.7% (poor) | 0.23 Mbps |
| 150 | all | 17.8% (unusable) | 0.10 Mbps |

Every person connected at every size, and nobody was dropped. Quality fell because the laptop was
doing both jobs: the simulated phones alone used about three processor cores. So this shows the
system copes with 150 *connections*, and says nothing about the quality a proper server gives.

**What 150 people need:** about 1.3 Mbps each, so roughly **200 Mbps out of the server**. At 60
students, about 80 Mbps.

## 3. Profile to approve

| | Tested here | Needed on the real server |
| --- | --- | --- |
| Students in one class | 150 (app), 25 (clean video) | 60 now, 150 at most |
| Host | Camera and screen | Same |
| Students' microphones on at once | 5 | 5 |
| Students' cameras | Off | Off by default; each one adds a stream for everyone |
| Classes at the same time | 1 | 1 (tell us if you plan more) |

**Passes when:** under 1% lost, for 15 minutes, at 60 and at 150 watching, with the simulated phones
on a different machine from the server.

## 4. Free plans

Based on the client's plan: 6 days a week, 4 hours a day, about 60 students.

| Service | Free | Expected | Verdict |
| --- | --- | --- | --- |
| LiveKit Cloud | 5,000 minutes a month | about 380,000 | **Must pay, or run our own.** $236–$573 a month, or about £11–£21 for our own server ([ADR-010](decisions/ADR-010-video-hosting.md)) |
| Neon | 100 compute-hours a month | 26 at its smallest size during 104 class hours, up to 104 if it scales to one full unit, plus quieter hours | **Probably fits; watch the 70% warning** in the first month |
| Oracle VM | 2 processors, 12 GB, shared by staging and production | The app and worker use about 0.3 GB each | Fits. Our own video server should be a separate machine |
| Cloudflare R2 | 10 GB | Photos and 30 backups, well under 1 GB | Fits |
| Text messages | None | One for each sign-in | Paid from day one |

**First day:** only **30 sign-in codes an hour** can be requested from one internet address. It limits the
cost of someone abusing the text messages. If a class signs in for the first time on one Wi-Fi,
the 31st person waits. Either have people sign in at home beforehand, or ask us to raise the limit
for launch.

## 5. Sign-off

- [ ] The profile in §3 is right.
- [ ] Video hosting is chosen (ADR-010).
- [ ] The video test was repeated on that server and passed. Result: ____
- [ ] The app test was repeated on staging. Result: ____

| Name | Date | Decision |
| --- | --- | --- |
| | | |

How to run the tests: [infra/load/README.md](../infra/load/README.md).
