# Background Jobs and Event Processing

## 1. Purpose

Use background processing for work that should not depend on an HTTP request remaining open, especially notifications, reminders, retries, attendance reconciliation and cleanup.

**Initial recommendation:** BullMQ + Redis worker, with a PostgreSQL transactional outbox. Do not introduce a complex event bus for the first release.

## 2. Job categories

| Job | Trigger | Retry behavior |
|---|---|---|
| Registration notification | Student registration/approval | Retry transient provider failures |
| Meeting reminder | Scheduled time before meeting | Idempotent per user/meeting/reminder type |
| Meeting cancellation notification | Meeting cancelled | Retry transient failures |
| Push notification | Application event | Retry with bounded backoff |
| SMS delivery | OTP or operational message | OTP delivery retries must respect expiry and provider policy |
| Attendance reconciliation | Meeting ended / periodic scan | Idempotent |
| Expired OTP cleanup | Periodic schedule | Safe repeat |
| Session cleanup | Periodic schedule | Safe repeat |
| Outbox dispatch | New outbox event | Retry until published/handled or dead-lettered |

## 3. Transactional outbox

Avoid the dual-write problem where a database change succeeds but publishing its notification/job fails.

Example meeting creation:

1. Start a PostgreSQL transaction.
2. Insert meeting.
3. Insert join-code hash and metadata.
4. Insert an outbox event such as `meeting.created`.
5. Commit.
6. Worker/dispatcher reads the outbox event.
7. Worker enqueues or handles the event.
8. Mark it dispatched/processed.
9. Retry transient failures.

The business record and outbox event must commit together.

## 4. Processing flow

```mermaid
flowchart LR
  API[Express API] --> TX[PostgreSQL transaction]
  TX --> M[Meeting record]
  TX --> O[Outbox event]
  O --> W[Outbox dispatcher / worker]
  W --> Q[BullMQ / Redis]
  Q --> J[Job processor]
  J --> P[SMS / Push provider]
  J --> DB[(PostgreSQL status)]
  J -->|Transient failure| R[Retry with backoff]
```

## 5. Reliability rules

- Assume at-least-once processing; design handlers to be idempotent.
- Give every job a stable business idempotency key.
- Use bounded exponential backoff with jitter for transient failures.
- Do not retry permanent validation or authorization errors indefinitely.
- Configure attempts, backoff, timeout and retention per job type.
- Use dead-letter/failed-job review for exhausted jobs.
- Record provider message IDs and delivery outcomes.
- Keep payloads minimal; avoid secrets and unnecessary personal data.
- Monitor queue depth, oldest-job age, failure rate and retry count.

## 6. Worker deployment

Run the worker as a separate process from the API, using the same versioned codebase and configuration. Ensure graceful shutdown stops taking new jobs and allows in-flight jobs to finish or be safely retried.

## 7. Operational monitoring

Track:

- Waiting, active, completed and failed jobs.
- Oldest pending outbox event.
- Retry volume and exhausted jobs.
- SMS/push provider errors and latency.
- Attendance reconciliation backlog.
- Worker heartbeat and crash/restart count.

Redis persistence and availability must be configured for the queue's reliability requirements. Do not configure BullMQ queue keys to be evicted as disposable cache entries.
