# ADR-010: Video Hosting (LiveKit Cloud or Self-Hosted)

- **Status:** Accepted 2026-12-16: **option 2, our own server.** The load test on it is still to do.
- **Date:** 2026-12-10

## Context

ADR-003 chose LiveKit for media and left hosting open. A class is up to about 150 students for an
hour: roughly 9,000 participant-minutes. LiveKit Cloud's free plan allows 5,000 minutes a month and
100 concurrent connections, so it cannot carry even one full class.
[LIVEKIT_SPIKE.md](../LIVEKIT_SPIKE.md) §8 has the pricing read on 2026-12-10, the cost model and
the measured input (about 1.3 Mbps per viewer for a full-size 720p-class stream, from a local load
test; phone measurements are still outstanding).

## Options

1. **LiveKit Cloud, Ship plan** (from $50/month; 150,000 minutes and 250 GB included; $0.0005 per extra
   minute and $0.12 per extra GB). Managed; cost rises with bandwidth. At 150 students the
   estimated monthly bill is about $50–$125 for 10 class hours and $84–$546 for 40, depending on
   how much video each student receives (0.3–1.3 Mbps).
2. **Self-hosted LiveKit on a London server.** Fixed server cost, but the school's operator
   runs TLS, ports, upgrades, monitoring and outages. The free Oracle VM is shared with the API, so
   a dedicated VM is the safer choice.
3. **LiveKit Cloud, Scale plan** (from $500/month). Only if usage approaches the Ship allowances for
   several months.

## Decision (2026-12-16)

LiveKit on its own OVHcloud VPS-3 (Germany, £12.72 a month incl. VAT), set up from `infra/video`
([DEPLOYMENT_RUNBOOK.md §13](../DEPLOYMENT_RUNBOOK.md)). At 60 students, 4 hours a day, LiveKit Cloud would cost $236–$573 a month
(below). In return we do the updates and watch it, and one server failing stops live classes: LiveKit Cloud is the
fallback, by settings only. It is in Germany, not London, because that is where the ordered plan is offered.

## First proposal (2026-12-10, replaced)

Start Phase 10 on **LiveKit Cloud Ship** with a spending alert, and review self-hosting after the
beta using real usage. Reason: it removes operations work during the riskiest build phase, and
the likely cost at this school's size is modest.

## Client input (2026-12-11)

The client expects classes **6 days a week, about 4 hours a day, about 60 students** (one
instructor). That is about **104 class hours a month** (6 × 4 × 52 ÷ 12), **6,240 student-hours**
and **380,640 participant-minutes** (61 people). Assumes students' cameras are off and one
instructor stream (camera or screen share) reaches everyone; student cameras multiply the cost.

| Average video per student | Download per month | LiveKit Cloud Ship ($50 + $115 extra minutes + extra GB at $0.12) |
| --- | --- | --- |
| 0.3 Mbps (mostly slides) | 842 GB | about **$236/month** |
| 0.6 Mbps | 1,685 GB | about **$337/month** |
| 1.3 Mbps (full camera, measured locally) | 3,650 GB | about **$573/month** (Scale: about $565) |

Self-hosting on one London VPS with unmetered traffic (OVHcloud UK lists about £11/month incl.
VAT for 4 vCores and £21 for 8, read 2026-12-11; check before ordering) needs at most ~80 Mbps
at peak for this class size. At this usage self-hosting is roughly 10–25× cheaper, so it is now
the leading option, with LiveKit Cloud kept as the emergency fallback (only settings change).
Still to confirm with a load test on the chosen server (Phase 12) and the owner's acceptance of
the operations work and single-server risk.

## Open questions (needed to confirm)

- The client's planned 150-student class hours per month.
- The real average video bitrate per student (phone test, spike §5.3).
- Whether iOS and Android screen share work on real devices. If iOS fails, this ADR waits for a
  decision with the owner.
- Region: LiveKit Cloud picks a nearby region; check that a London point of presence is used for
  the London client and Bangladesh testers.

## Consequences

- `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` become server secrets on staging and
  production (see ENVIRONMENT.md §1.4).
- No data goes to LiveKit the company, so no agreement with it is needed unless we use the fallback.
