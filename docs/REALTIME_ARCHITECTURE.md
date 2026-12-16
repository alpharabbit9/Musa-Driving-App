# Real-Time Meeting Architecture

## 1. Separate the two real-time concerns

### Media communication

LiveKit handles:

- Audio and video transport.
- Screen sharing.
- Participant media tracks.
- Media connection quality.
- Room participant connection events.

### Application communication

The Express API and, only where needed, Socket.IO handle:

- Meeting schedule/status updates.
- Waiting-room or administrative application state.
- In-app notification events.
- Application-specific live updates not already provided by LiveKit.

Do not add Socket.IO for features already adequately covered by LiveKit.

## 2. Room lifecycle

1. An authorized administrator/instructor creates a meeting through the API.
2. The API stores the meeting and its lifecycle state in PostgreSQL.
3. The administrator creates a join code; only its hash is stored.
4. A participant authenticates and submits the meeting ID and join code.
5. The API validates active account, session, meeting state, code, enrollment/access, restrictions and capacity.
6. The API derives a stable participant identity and least-privilege grants.
7. The API issues a short-lived LiveKit token.
8. The client connects to the LiveKit room.
9. LiveKit sends signed server webhooks for participant events.
10. The backend processes events idempotently and updates attendance intervals.

## 3. Join-token sequence

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant DB as PostgreSQL
  participant LK as LiveKit

  Client->>API: POST meeting join (meeting ID + code)
  API->>DB: Validate session, account, meeting, code and access
  DB-->>API: Authorized meeting and policy
  API->>API: Derive identity and media grants
  API->>LK: Create signed short-lived participant token
  LK-->>API: Token
  API-->>Client: Token + LiveKit connection URL
  Client->>LK: Connect to room
  LK-->>API: Signed participant webhooks
  API->>DB: Deduplicate event and update attendance
```

## 4. Identity and permissions

- Room names are generated/selected by the server.
- Participant identity is derived from the authenticated user and meeting context.
- Students receive participant permissions only.
- Instructor privileges are granted only after checking the instructor's assignment and meeting authority.
- Never accept client-supplied `isHost`, room name, identity or publish grants as authorization evidence.
- Token lifetime should be short and configurable.
- Revocation and removal: the **room guard** (AUTHORIZATION §7). It is needed because an open-source
  LiveKit server lets a removed person back in with a token that hasn't expired, even when asked to
  refuse it. Measured: such a person is out again in about 0.2 seconds.

## 5. Capacity and media behavior

The expected meeting size is 100–150 participants. Capacity testing must model actual media behavior, not only connected participant count.

Test:

- Number of camera publishers.
- Number of microphone publishers.
- Subscriber distribution.
- Screen-sharing publisher and viewers.
- Instructor presentation workflow.
- Mobile device performance and network variability.
- Concurrent meetings.
- Reconnection storms.
- LiveKit deployment/provider capacity and regional latency.

Use an appropriate scalable video strategy (for example, simulcast/adaptive subscriptions where supported) rather than sending every video stream to every mobile device. Prioritize instructor, active speaker and shared presentation in the client UI.

## 6. Webhooks

- Verify webhook signatures.
- Deduplicate using provider event ID.
- Persist event receipt/processing state.
- Make handlers idempotent.
- Handle out-of-order events safely.
- Retry transient failures.
- Reconcile state after missed or delayed events.
- Keep provider event payloads only as long as operationally necessary.

## 7. Failure cases

| Failure | Expected behavior |
|---|---|
| API unavailable | No new join authorization; existing media behavior follows LiveKit token policy |
| LiveKit unavailable | Show connection failure; do not fabricate attendance |
| Webhook delayed | Reconciliation repairs attendance from trusted provider data where available |
| Duplicate webhook | Ignore duplicate side effect |
| Participant reconnects | Start a new attendance interval |
| Account suspended | No new tokens; the room guard removes them from any live class at once |
| Removed person returns with an old token | The join webhook makes the room guard remove them again |
| LiveKit doesn't answer a host control | The rule is saved and applies at the next join; the host is told to try again; the 2-minute check repeats it |
| Meeting cancelled | Deny new joins and execute room closure/removal policy |
| Capacity reached | Deny additional joins with a clear error |

## 8. Open decisions

- Whether to use managed LiveKit or self-host.
- Exact room creation/deletion lifecycle.
- Whether meetings are recorded (not assumed).
- Whether a waiting room is required.
- Exact capacity enforcement behavior and safety margin.
- Token TTL and participant removal strategy after account suspension.
