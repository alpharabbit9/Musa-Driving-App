# ADR-002: Enforce One Active Session per User

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The platform supports Next.js web and Flutter mobile clients. The confirmed product rule is one active session per user across all platforms.

The product owner explicitly chose: when a user is already signed in on one device, a login from another device must be rejected until the previous session is logged out.

## Decision

Maintain server-side session records in PostgreSQL. Enforce at most one active session per user using a database uniqueness invariant and atomic session creation.

A second login returns a conflict such as `409 ACTIVE_SESSION_EXISTS`. It must not silently revoke or replace the existing session.

## Implementation requirements

- Use short-lived access credentials and rotating refresh credentials.
- Store only a hash of refresh tokens.
- Store session expiry and revocation state.
- Use secure cookies for web and platform secure storage for mobile.
- Revoke the server-side session on logout.
- Revoke active sessions when accounts are suspended/deactivated.
- Detect refresh-token reuse.
- Provide a secure lost-device/session-revocation support path.
- Handle concurrent login attempts transactionally.

## Consequences

### Positive

- Clear cross-platform single-session behavior.
- Session state can be checked centrally.
- A lost or compromised session can be revoked server-side.

### Negative

- Users may be locked out if a device is lost or cannot log out.
- Session checks require database-backed state or a carefully invalidated cache.
- Support/admin recovery process is required.

## Alternatives considered

### New login invalidates old session

Rejected because it contradicts the confirmed product decision.

### One session per device

Rejected because it contradicts the one-session-across-platforms requirement.

## Open implementation parameters

Access-token lifetime, refresh-token lifetime, idle timeout and recovery verification policy must be configured and approved before release.

## Amendment: website sessions (2026-12-15, approved; built in Phase 13)

- One active session per user stays, across the app and the website (product owner decision).
- A website session that hasn't been refreshed for **30 minutes** can be replaced by a new sign-in. Otherwise someone who closed a browser without signing out would be locked out of the app until an admin helped. An open website page refreshes well within that time.
- An app session is never replaced this way.
- The conflict answer says whether the other sign-in is the app or the website.

## Amendment: instructors and admins on the app and the website (2026-12-21, approved)

- Instructors and admins can be signed in on the app **and** the website at once: one session of each. A second phone, or a second browser, is still refused.
- Students keep one active session across both. Someone with a student role and a staff role follows the staff rule.
- `sessions.staff` is set at sign-in and follows role changes. Partial unique indexes enforce both rules in PostgreSQL. When a person stops being staff while signed in on both, one session ends.
- A website session closed for 30 minutes still gives way to a new website sign-in, and for students to an app sign-in.
- If a person opens the same live class in both places, the newest connection takes over.
- This replaces "One session per device: rejected" above for staff only.
