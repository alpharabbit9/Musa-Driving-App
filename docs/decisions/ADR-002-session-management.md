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
