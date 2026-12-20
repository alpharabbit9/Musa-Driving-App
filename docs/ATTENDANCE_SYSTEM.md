# Attendance System

## 1. Objective

Calculate attendance fairly and reliably from actual meeting participation. Attendance must survive reconnects, app crashes, browser closure, network loss and duplicate provider events.

**Confirmed business rule:** A participant is considered present only after attending at least a minimum percentage of the meeting.

**Threshold:** 10% of the class's live time (product owner, 2026-12-16). Admins can change it in Platform settings.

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

**As built (Phase 11).** The minimum is the client's; the rest are the proposed answers (plan.md A4), not yet confirmed.

| # | Built as |
| --- | --- |
| 1 | 10%: the default of `attendanceThresholdPercent` in platform settings. If an admin clears it, results are "pending"; setting it again works out ended classes' results from then on. |
| 2 | The time the class was actually live (start to end), never the scheduled time. |
| 3, 4 | Yes: only time in the room counts. |
| 5 | No grace period. LiveKit itself keeps a dropped connection for up to about 20 seconds before it reports a leave, so a short drop is counted as attended. |
| 6 | Merged, so no time is counted twice. |
| 7 | Yes, staff are left out. |
| 8 | A cancelled class has no attendance; a shortened one uses its real length. |
| 9 | Yes: admins only, after the class ended, with a reason. Audited with before and after. |
| 10 | Compared unrounded; the app shows the percentage rounded down, so 79.9% never reads as 80%. |

## 7. Reconciliation

A scheduled worker should inspect meetings that have ended and attendance intervals that remain open. Reconcile with trusted LiveKit room/participant information where available. Close stale intervals using a documented timeout rule and preserve the reason/source of the correction.

Reconciliation must be idempotent and auditable. Never invent attendance duration when evidence is unavailable; mark uncertain records for review.

**The rule as built (Phase 11, `attendance-reconciliation.ts`).** Every 2 minutes; a class is
finalised 2 minutes after it ends. The open intervals are listed before LiveKit is asked, so a person
who joins during the question is left for the next run. For each interval with no leave time:

| LiveKit says | Class | What happens |
| --- | --- | --- |
| The connection is still in the room | Ended | Closed at the class's end time (source RECONCILIATION). |
| The connection is still in the room | Live | Nothing. |
| The connection (or the room) is gone | Either | Closed with no time counted (left = joined), marked for review; the result is pending until an admin corrects it or LiveKit's own late "left" event replaces it with the real time. |
| No answer (LiveKit unreachable) | Either | Nothing; tried again next run. One hour after the class ended it is finalised with these intervals marked for review. |

Event ordering (§4) is handled when events arrive: one interval per LiveKit connection (participant
SID); a leave that arrives before its join builds the interval from the join time carried in the
event; a repeated join changes nothing; a new connection ends the same person's older open one at
its own join time; a real leave time replaces any inferred one; `room_finished` closes everyone; an
admin correction is never overwritten.

The same 2-minute run also checks who is in each live room against the database (the room guard,
REALTIME_ARCHITECTURE §4).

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

**Checked on a real LiveKit server (2026-12-15).** A scripted class on a local server, then the same
class hosted from the app: 102 s recorded against 102 s observed; 100 s against 94 s for a student who
crashed and reconnected (the 20-second rule above); 12 s against 13 s for one who was removed.
