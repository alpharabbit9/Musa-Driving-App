# ADR-010: Video Hosting (LiveKit Cloud or Self-Hosted)

- **Status:** Proposed. Needs the client's approval (plan.md Phase 9 exit). Not decided.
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

## Proposed decision

Start Phase 10 on **LiveKit Cloud Ship** with a spending alert, and review self-hosting after the
beta using real usage. Reason: it removes operations work during the riskiest build phase, and
the likely cost at this school's size is modest.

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
- A data processing agreement with LiveKit is needed (plan.md Phase 12, UK GDPR).
