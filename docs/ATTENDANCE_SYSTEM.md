# Attendance System

## 1. Objective

Calculate attendance fairly and reliably from actual meeting participation. Attendance must survive reconnects, app crashes, browser closure, network loss and duplicate provider events.

**Confirmed business rule:** A participant is considered present only after attending at least a minimum percentage of the meeting.

**Not yet specified:** The percentage threshold. It must remain configurable and must be approved by the product owner before production release.

## 2. Source of truth

- LiveKit server-side participant events are the primary evidence of connection/disconnection.
- PostgreSQL stores processed attendance intervals and event identities.
- Client leave requests may be useful hints but are not authoritative.
- A reconciliation process handles missed or delayed events.

## 3. Data model

### `attendance_events`

Stores provider event identity, event type, meeting/participant references, event timestamp, received timestamp and processing status. Enforce uniqueness on provider event ID.

### `attendance_sessions`

One row per continuous participation interval:

- `id`
- `meeting_id`
- `user_id`
- `joined_at`
- `left_at` (nullable while open)
- `source`
- `created_at`
- `updated_at`

A reconnect creates another interval. Do not overwrite the previous interval.

### Optional `attendance_summaries`

Stores calculated total duration, meeting duration, percentage, eligibility and calculation timestamp. It is a derived result; intervals remain the evidence.

## 4. Event processing

```mermaid
flowchart TD
  A[LiveKit signed webhook] --> B[Verify signature]
  B --> C{Valid?}
  C -- No --> D[Reject and record security event]
  C -- Yes --> E[Check provider event ID]
  E --> F{Already processed?}
  F -- Yes --> G[Return success without duplicate side effect]
  F -- No --> H[Resolve meeting and participant]
  H --> I[Transactionally update interval and event record]
  I --> J[Recalculate or mark summary dirty]
  J --> K[Commit]
```

Handle provider event ordering carefully. A disconnect arriving before a delayed connect, or a repeated connect event, must not create invalid duplicate intervals. Use provider timestamps and a documented reconciliation rule.

## 5. Attendance calculation

For a meeting with scheduled/actual attendance window:

- Determine the approved meeting duration \(D\).
- Collect the participant's valid intervals.
- Clip intervals to the attendance window.
- Merge overlapping intervals so time is not double-counted.
- Sum the resulting durations to obtain \(A\).
- Calculate attendance percentage:

\[
P = \frac{A}{D} \times 100
\]

Eligibility:

\[
\text{Present} \iff P \geq T
\]

where \(T\) is the configured minimum percentage.

The definition of \(D\) must be decided: scheduled duration, actual room-open-to-close duration, or another approved policy. Do not silently change the denominator.

## 6. Required policy decisions

Before implementation is finalized, the product owner must decide:

1. Minimum attendance percentage \(T\).
2. Whether denominator is scheduled duration or actual meeting duration.
3. Whether late joins count from actual join time (normally yes).
4. Whether early departures reduce attendance (normally yes).
5. Whether there is a reconnect grace period.
6. How to handle overlapping intervals.
7. Whether instructors/admins are excluded from student attendance.
8. How cancelled, shortened or rescheduled meetings are treated.
9. Whether manual attendance corrections are allowed and who can approve them.
10. How rounding is performed at the threshold.

Until decided, keep the threshold and policy in configuration and mark attendance as pending/unfinalized rather than guessing.

## 7. Reconciliation

A scheduled worker should inspect meetings that have ended and attendance intervals that remain open. Reconcile with trusted LiveKit room/participant information where available. Close stale intervals using a documented timeout rule and preserve the reason/source of the correction.

Reconciliation must be idempotent and auditable. Never invent attendance duration when evidence is unavailable; mark uncertain records for review.

## 8. Security and audit

- Verify webhook signatures.
- Deduplicate provider events.
- Use database transactions.
- Record source timestamps and processing timestamps.
- Restrict attendance reads by group/meeting scope.
- Audit manual corrections, including actor, reason and before/after values.
- Do not accept a client-submitted duration as authoritative.

## 9. Test cases

- Normal join and leave.
- Late join.
- Early leave.
- Multiple reconnects.
- App crashes without leave request.
- Duplicate connect/disconnect events.
- Out-of-order events.
- Missed webhook followed by reconciliation.
- Participant removed by instructor.
- Meeting ends while participant remains connected.
- Participant exactly at threshold.
- Participant just below threshold.
- Overlapping intervals.
- Meeting cancelled or shortened.
