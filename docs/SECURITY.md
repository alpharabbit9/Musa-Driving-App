# Security Architecture

## 1. Security objectives

Protect user accounts, student information, meeting access, attendance integrity, administrative actions and service availability.

Apply least privilege, defense in depth, secure defaults and auditable operations.

## 2. Security controls

| Area | Required controls |
|---|---|
| Transport | HTTPS/TLS for all client and provider communication |
| Authentication | OTP protections, hashed refresh tokens, session revocation |
| Authorization | RBAC + resource-level policies + active-account checks |
| API | Zod validation, body limits, timeouts, centralized errors |
| Database | Least-privilege credentials, parameterized Prisma access, backups |
| CORS | Explicit trusted origins; no wildcard with credentials |
| CSRF | Protection for cookie-authenticated state-changing requests |
| XSS | Context-aware output handling and safe frontend practices |
| Secrets | Deployment secret manager; no secrets in source control |
| Logging | Structured logs with sensitive-field redaction |
| Webhooks | Signature verification, timestamp/replay checks and deduplication |
| Files | Type/size validation and private storage if uploads are introduced |
| Audit | Durable administrative action records |
| Dependencies | Vulnerability scanning, lockfiles and timely updates |
| Recovery | Automated backups and tested restoration |

## 3. Sensitive data handling

Never log or expose:

- OTP values.
- Raw access or refresh tokens.
- LiveKit API secrets.
- Raw meeting join codes.
- Passwords or authentication secrets if password auth is ever added.
- Unnecessary personal/device information.

Store hashes for refresh tokens and join codes. Protect OTP verification material with an appropriate keyed hashing strategy. Encrypt sensitive data in transit and rely on managed encryption-at-rest capabilities where available.

## 4. Meeting access security

A forwarded meeting link or join code must not be enough to enter.

The API must require a valid authenticated session, active account, applicable enrollment/access, valid meeting state, valid join code, no restriction, and available capacity before generating a LiveKit token.

The API chooses the LiveKit room, identity, metadata and permissions. Use short-lived tokens and least-privilege participant grants. Never expose LiveKit API secrets to clients.

## 5. Webhook security

- Verify LiveKit webhook signatures using the official SDK/mechanism.
- Validate the event timestamp or provider-defined freshness mechanism where available.
- Persist provider event identity and reject duplicates.
- Process state changes transactionally.
- Do not trust unsigned client-supplied attendance events.
- Keep webhook secrets in a secret manager.
- Record rejected/invalid webhook attempts without logging sensitive payload fields.

## 6. Administrative security

Audit who performed each sensitive action, what target was affected, when it occurred and the relevant before/after state where safe. Restrict admin APIs server-side. Consider step-up verification for high-impact operations. Do not allow a frontend role selector to grant privileges.

## 7. Security scenarios to automate

1. Suspended user attempts OTP login.
2. Pending student requests course or meeting data.
3. Student accesses another student's private record.
4. Instructor manages a meeting outside assigned scope.
5. Student attempts to obtain host/publisher privileges.
6. Expired or revoked refresh token is reused.
7. Refresh-token rotation reuse is detected.
8. OTP challenge is replayed or brute-forced.
9. Meeting code for another meeting is submitted.
10. Forwarded code is used by an unapproved account.
11. Revoked session attempts to obtain a LiveKit token.
12. Webhook signature is invalid.
13. Duplicate webhook is delivered.
14. Participant attempts to exceed meeting capacity.
15. Device/session is administratively revoked while in use.

## 8. Operational security

- Separate development, staging and production secrets.
- Restrict production access and review it periodically.
- Patch dependencies and base images.
- Monitor unusual OTP, login, join-token and admin activity.
- Test backup restoration, not merely backup creation.
- Define incident response and credential rotation procedures.
- Set retention periods for logs and personal data.
