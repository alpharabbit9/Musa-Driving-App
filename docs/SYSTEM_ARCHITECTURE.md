# System Architecture

**Status:** Proposed baseline based on confirmed product requirements  
**Last updated:** 2026-12-07

## 1. Purpose and scope

This document defines the high-level architecture for the driving-school online theory-class platform.

### In scope

- Student self-registration using a phone number and OTP.
- Manual administrator approval of student registrations.
- User, role, course, group, enrollment, and instructor management.
- Scheduled and instant online theory meetings.
- Meeting access using an administrator-generated join code.
- Audio/video meetings using LiveKit.
- Attendance calculated from trusted meeting participation intervals.
- Notifications, administrative audit trails, and operational security.

### Out of scope for the current release

- Practical driving lesson scheduling.
- Vehicle or instructor fleet management.
- In-car lesson tracking.
- Physical driving-test management.

## 2. Architecture decision

Use a **modular monolith with event-driven background processing**.

The API is one deployable Express application whose business capabilities are separated into domain modules. A separate worker process handles asynchronous jobs. Do not introduce independently deployed microservices until there is a demonstrated operational or scaling reason.

Why this is the recommended starting point:

- One deployment and transaction boundary for core business workflows.
- Clear module ownership without distributed-system complexity.
- Easier local development, testing, debugging, and deployment.
- Modules can later be extracted if genuine scale or team boundaries justify it.

## 3. Logical architecture

```mermaid
flowchart TB
  WEB[Next.js Web App]
  MOB[Flutter Mobile App]
  API[Express TypeScript API]
  DB[(PostgreSQL)]
  REDIS[(Redis)]
  WORKER[BullMQ Worker]
  LK[LiveKit]
  SMS[SMS / OTP Provider]
  PUSH[FCM / APNs]
  OBJ[Private Object Storage]

  WEB -->|HTTPS REST| API
  MOB -->|HTTPS REST| API
  API --> DB
  API --> REDIS
  API -->|Authorize and issue token| LK
  LK -->|Signed webhooks| API
  API -->|Enqueue jobs| REDIS
  WORKER --> REDIS
  WORKER --> DB
  WORKER --> SMS
  WORKER --> PUSH
  API -.-> OBJ
```

## 4. Component responsibilities

| Component | Responsibility | Authority |
|---|---|---|
| Next.js | Web UI, forms, dashboards, meeting client integration | No trusted business authority |
| Flutter | Android/iOS UI and meeting client integration | No trusted business authority |
| Express API | Authentication, authorization, business rules, REST contracts | Enforces application policy |
| PostgreSQL | Users, roles, enrollments, meetings, attendance, audit and outbox records | Primary source of truth |
| Prisma | Typed database access and schema migrations | Database access layer |
| Redis | Rate-limit counters, queue transport, short-lived coordination/cache | Not the durable business source of truth |
| BullMQ worker | Notifications, retries, reminders, reconciliation and cleanup | Executes durable/retryable work |
| LiveKit | Audio/video transport and room participant events | Media plane only |
| SMS provider | OTP delivery | Delivery provider, not identity authority |
| FCM/APNs | Push delivery | Delivery provider |
| Object storage | Optional private files/materials | File storage only |

**Critical boundary:** LiveKit does not decide whether a person is an approved student, enrolled in a group, permitted to enter a meeting, or eligible for attendance credit. The application API makes those decisions.

## 5. Backend module boundaries

Recommended structure:

```text
apps/api/
├── src/
│   ├── config/
│   │   ├── env.ts
│   │   ├── database.ts
│   │   ├── redis.ts
│   │   └── app.ts
│   ├── modules/
│   │   ├── auth/
│   │   ├── users/
│   │   ├── roles/
│   │   ├── courses/
│   │   ├── groups/
│   │   ├── enrollments/
│   │   ├── instructor-assignments/
│   │   ├── meetings/
│   │   ├── meeting-access/
│   │   ├── attendance/
│   │   ├── devices/
│   │   ├── notifications/
│   │   ├── administration/
│   │   └── audit-logs/
│   ├── integrations/
│   │   ├── livekit/
│   │   ├── sms/
│   │   └── push-notifications/
│   ├── infrastructure/
│   │   ├── queue/
│   │   ├── cache/
│   │   ├── logger/
│   │   └── storage/
│   ├── middleware/
│   │   ├── authenticate.ts
│   │   ├── authorize.ts
│   │   ├── rate-limit.ts
│   │   ├── error-handler.ts
│   │   └── request-id.ts
│   ├── shared/
│   │   ├── errors/
│   │   ├── utils/
│   │   ├── types/
│   │   └── constants/
│   ├── routes/
│   ├── app.ts
│   └── server.ts
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
└── tests/
```

A typical domain module owns its routes, controller, service, repository, validation schema, types, policy and tests. Keep HTTP handling thin. Put business rules in services and data access in repositories.

## 6. Core request flow

1. Web or mobile sends an HTTPS request to the API.
2. Middleware assigns a request ID, validates the session and applies rate limits.
3. The route validates input using Zod.
4. The service checks account state, role and resource-specific permissions.
5. The repository reads or writes PostgreSQL using Prisma.
6. If asynchronous work is required, the same transaction records an outbox event.
7. The worker processes the event and retries retryable failures.
8. The API returns a consistent response.

## 7. Domain rules and invariants

- Phone numbers are normalized to E.164 before uniqueness checks.
- A phone-verified registration remains pending until an administrator approves it.
- Pending, rejected, suspended and deactivated accounts cannot access protected learning resources.
- A user may hold multiple roles unless the product owner explicitly restricts this.
- A user may have only one active application session across web and mobile.
- A second login is rejected while the current session remains active. It does not silently revoke the existing session.
- A meeting join code is an access credential, not a replacement for authentication or account approval.
- Meeting entry is authorized by the API before a LiveKit token is issued.
- Attendance is derived from trusted provider events and reconciliation, not solely from client leave requests.
- PostgreSQL remains authoritative for application data.

## 8. Deployment topology

Deploy at least these logical processes:

- Web application.
- API application.
- Background worker.
- PostgreSQL.
- Redis.
- LiveKit service or managed LiveKit provider.

Use separate development, staging and production environments. The API and worker may share the same codebase but run as separate processes. Use managed database/Redis services where practical.

## 9. Scalability approach

The initial meeting target is 100–150 participants per meeting. Validate actual media behavior, concurrent meetings, camera publishers, subscribers, screen sharing, device mix and network conditions. Participant count alone does not determine LiveKit capacity.

Scale the API horizontally only after ensuring shared session state, rate limiting and queue coordination are externalized. Scale workers independently by queue workload. Tune PostgreSQL connection pooling and indexes from observed query plans.

## 10. Observability

- Structured Pino logs with request IDs.
- Sentry or equivalent error monitoring.
- Health and readiness endpoints.
- Metrics for API latency, error rates, queue depth, job retries and database pool saturation.
- LiveKit room and webhook processing metrics.
- Alerts for failed notification delivery, webhook backlog and worker unavailability.
- Never log OTPs, raw refresh tokens, join codes, LiveKit secrets or sensitive personal data.

## 11. Open decisions

The following require product or operational confirmation:

- Minimum attendance percentage and rounding policy.
- Whether meeting join codes are reusable, single-use, or limited by a redemption policy.
- Join-code expiry and rotation policy.
- Whether meetings are limited to a single group or can target multiple groups.
- Exact session and access-token lifetimes.
- Notification channels and provider selection.
- Recording, retention and consent policy, if recording is ever introduced.
- Hosting region, availability objectives and disaster-recovery targets.
