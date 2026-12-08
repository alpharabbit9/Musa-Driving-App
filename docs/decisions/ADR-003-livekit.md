# ADR-003: Use LiveKit for Meeting Media

- **Status:** Accepted as the media architecture choice; hosting model remains open
- **Date:** 2026-12-07

## Context

The application needs online theory meetings with an expected 100–150 participants per meeting, including audio/video and screen sharing. The application also needs authoritative meeting access and attendance records.

## Decision

Use LiveKit for real-time media transport. The Express API remains responsible for application identity, approval, enrollment, meeting authorization, room selection, participant identity and token grants.

Use signed LiveKit server webhooks as trusted input for attendance processing. Use Socket.IO only for application events that LiveKit does not already provide.

## Security boundary

LiveKit is not the source of truth for:

- Account approval.
- Roles and instructor assignments.
- Course enrollment.
- Join-code validity.
- Meeting restrictions.
- Attendance eligibility.

The backend validates those conditions before issuing a short-lived LiveKit token.

## Consequences

### Positive

- Dedicated media infrastructure rather than custom WebRTC signaling/media implementation.
- Clear separation between application policy and media transport.
- Provider events can support reliable attendance interval tracking.

### Negative

- Additional service/provider dependency and operational cost.
- Webhook verification, retries, deduplication and reconciliation are required.
- Media capacity depends on publisher/subscriber behavior, not only participant count.

## Alternatives considered

### Build custom WebRTC infrastructure

Rejected for the initial release due to the complexity of signaling, routing, media scaling and operational reliability.

### Use Socket.IO as the media layer

Rejected because Socket.IO is not an audio/video media transport.

## Open decisions

- Managed LiveKit versus self-hosted deployment.
- Room lifecycle and cleanup policy.
- Token lifetime and participant removal behavior.
- Whether recording is ever required.
- Capacity/load-test targets and hosting region.
