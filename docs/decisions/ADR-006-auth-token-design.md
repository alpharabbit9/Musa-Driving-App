# ADR-006: Authentication Token Design

- **Status:** Proposed (token lifetimes need product-owner approval before release)
- **Date:** 2026-12-08

## Context

Users sign in with a phone number and an SMS one-time code (AUTHENTICATION.md). ADR-002 requires one active session per user across all platforms, server-side revocation, hashed refresh tokens and refresh-token reuse detection. Lost-device recovery is admin-only (plan.md D4). The API must stay cheap on Neon's free tier (plan.md §3.3).

## Decision

Use a short-lived signed access token plus an opaque, rotating refresh token, both tied to a server-side session row.

| Item | Design |
| --- | --- |
| Access token | JWT signed with HS256 using `ACCESS_TOKEN_SECRET`. Claims: `sub` (user id), `sid` (session id), `iat`, `exp`. No roles or personal data. Lifetime **15 minutes** (proposed). |
| Refresh token | 256-bit random value, sent to the client once. The server stores only `HMAC-SHA256(REFRESH_TOKEN_HASH_SECRET, token)`. Lifetime **30 days** (proposed), rotated on every use. |
| Session check | Every authenticated request verifies the JWT, then confirms the session row is not revoked or expired and the account is still `ACTIVE`. |
| One session | A partial unique index on `sessions(user_id) WHERE revoked_at IS NULL`. A second sign-in returns `409 ACTIVE_SESSION_EXISTS`; it never replaces the existing session. |
| Reuse detection | Each session keeps its current refresh-token hash and a token family. Presenting an already-rotated token revokes the session and logs a security event. |
| OTP | 6 digits from a secure generator, stored as `HMAC-SHA256(OTP_HASH_SECRET, phone + purpose + code)`, 5-minute expiry, limited attempts per challenge, single use. Never logged. |
| Mobile storage | Tokens are kept in `flutter_secure_storage` (Keychain / Android Keystore). |
| Web (Phase 13) | Refresh token in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie; never in `localStorage`. |

The Flutter Dio client refreshes with a single-flight lock: concurrent `401`s wait for one refresh, then retry once.

## Implementation requirements

- Lifetimes and OTP limits are configuration, not constants.
- Sign-out, suspension, deactivation and admin revocation set `revoked_at` on the session.
- Rate limits for OTP request and verify are stricter than for other endpoints (RATE_LIMITING.md); limit keys never contain raw phone numbers or codes.
- Tokens, codes and phone numbers are redacted from logs.
- The LiveKit token (Phase 9+) is minted only by the join endpoint after all eligibility checks, and lives **10 minutes**.

## Consequences

### Positive

- Revocation takes effect on the next request, because the session row is always checked.
- A stolen refresh token is detected the first time both parties use it.
- No personal data or roles live in the token, so role changes apply immediately.

### Negative

- One indexed primary-key lookup per request. This is cheap but means every request touches the database; a short-lived Redis cache of the session state can be added if Neon usage requires it.
- Users locked out by a lost phone depend on an admin (D4).

## Alternatives considered

### Long-lived JWT only

Rejected: cannot be revoked server-side, which breaks ADR-002.

### Opaque access tokens looked up on every request

Viable, but the signed JWT lets the API reject expired or forged tokens without a database call and keeps the door open to caching.

## Open parameters

Access and refresh lifetimes, OTP attempt limit and idle timeout must be approved before release (plan.md A6).

## Amendment: website tokens (2026-12-15, approved; built in Phase 13)

- The website's refresh token lives only in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie. The access token is kept in page memory.
- Website sessions last **14 days** and their refresh token is **not rotated**. Two tabs refreshing together would otherwise look like token reuse and sign the person out. The shorter lifetime and the cookie flags limit the risk. App tokens still rotate.
- Cookie routes also require the website's exact `Origin` and a custom header (CSRF protection).
- App and website refresh tokens are refused on each other's routes.
