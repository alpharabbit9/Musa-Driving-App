# ADR-007: Meeting Join-Code Policy

- **Status:** Proposed (needs product-owner confirmation before Phase 6; plan.md A2)
- **Date:** 2026-12-08

## Context

Entering a meeting requires a join code **and** an authenticated, active account with enrollment or access to the meeting, no restriction and free capacity (AUTHORIZATION.md §7, SECURITY.md). A forwarded code alone must never be enough. The docs require join codes to be stored hashed, but do not define their lifecycle. API_DESIGN.md lists create/rotate as admin-only.

## Decision (proposed)

- **Creation:** one code is generated automatically when a meeting is created and shown once to the creator. It can be shown again only by rotating it.
- **Format:** 8 characters from an unambiguous alphabet (no `0/O`, `1/I/L`), shown as `ABCD-EFGH`. Case-insensitive input.
- **Storage:** only `HMAC-SHA256(JOIN_CODE_HASH_SECRET, meetingId + code)` is stored. Raw codes are never logged or put in cache keys.
- **Reuse:** one code per meeting, reusable by every eligible student.
- **Expiry:** the code stops working when the meeting ends or is cancelled.
- **Rotation and revocation:** admins can rotate or revoke the code. The meeting's assigned instructor can also rotate it (this differs from API_DESIGN.md, which says admin-only). Rotating invalidates the old code immediately.
- **Hosts:** the assigned instructor and admins join without a code.
- **Abuse limits:** failed code attempts are rate-limited per user and per meeting, and repeated failures are recorded as security events.
- **Sharing:** the code is shown to eligible students in the app (meeting details) and in reminders only when they are enrolled, so students don't need it forwarded.

## Consequences

### Positive

- A leaked code is useless to anyone who is not an approved, enrolled student.
- Instructors can react to a leak during class without waiting for an admin.

### Negative

- A reusable code is easier to leak than per-student codes; the eligibility checks carry the real protection.
- Showing the code only once means the creator must rotate to see it again.

## Alternatives considered

### Per-student codes

Stronger, but more support load for 150–200 students and no real gain given the enrollment check.

### No join code (enrollment only)

Simpler, but the confirmed architecture docs require a code.

## Questions for the product owner

1. May the assigned instructor rotate the code, or only admins?
2. Should enrolled students see the code in the app, or receive it only from the instructor?

## Amendment: links, lookup and showing a code again (2026-12-15, approved; built in Phase 13)

- **Showing it again:** the class's hosts (people who can manage it) can see and share the code and link at any time. This replaces "shown once". The code is stored encrypted (AES-256-GCM, bound to the class id) beside its hash.
- **Finding a class by code:** a second hash, independent of the class id and unique among active codes, lets a person join with the code alone.
- **Link:** `https://join.<domain>/join/<code>`. It carries the code, so one tap is enough. Rotating the code also stops the old link.
- **Guessing:** an unknown code gets one generic answer, with limits per person and per network and a security event.
- Keys are derived from `JOIN_CODE_HASH_SECRET` with separate labels. Someone with both the database and that secret could read active codes. A code alone still admits nobody without an approved, enrolled account.
- Codes made before this change can't be shown again or found by code; hosts make a new one.
