# Rate Limiting and Abuse Prevention

## 1. Goals

Protect the API and third-party services against brute force, OTP abuse, credential abuse, meeting-token abuse and accidental overload without unfairly blocking legitimate users sharing a mobile carrier IP.

Use layered limits rather than one global limiter.

## 2. Endpoint policy

| Category | Dimensions |
|---|---|
| OTP request | Per normalized phone hash + per IP |
| OTP verification | Per challenge + per phone hash + per IP |
| Session refresh | Per session/account + per IP |
| Meeting join-token | Per user + per meeting + per IP |
| Registration status | Per challenge/session + per IP |
| Admin operations | Per admin user + per IP |
| General API | Per authenticated user or anonymous IP |

Numerical thresholds must be configurable and established through provider limits, usability testing and observed traffic. Do not hard-code arbitrary production values in route handlers.

## 3. Redis-backed implementation

Use Redis-backed counters for multi-instance deployments. Prefer atomic operations (Lua script or equivalent) so increment and expiry cannot race.

Example key shapes:

```text
rl:otp:request:<phone_hash>
rl:otp:verify:<challenge_id>
rl:session:refresh:<session_id>
rl:meeting:join:<user_id>:<meeting_id>
rl:api:user:<user_id>
```

Do not put raw phone numbers, OTPs, access tokens, refresh tokens or join codes into Redis keys.

## 4. Additional controls

- OTP resend cooldown.
- Maximum OTP attempts per challenge.
- Challenge invalidation after excessive failures.
- Progressive cooldown for repeated abuse.
- Request body size limits.
- API and provider timeouts.
- Concurrency limits for expensive operations.
- Meeting join capacity checks.
- Admin action audit logging.
- Provider spend/usage monitoring.

## 5. IP handling

Avoid permanent IP bans as a default. Mobile carriers, universities and workplaces may place many legitimate users behind one public IP. Combine IP-based limits with account/phone/challenge-based limits and use temporary escalation.

Only trust forwarded IP headers from known reverse proxies. Incorrect proxy configuration can make attacker-controlled headers appear authoritative.

## 6. Failure behavior

Decide explicitly whether each limiter fails open or closed when Redis is unavailable. For OTP, session and meeting-token endpoints, use a conservative fallback that does not silently remove abuse protection. Emit metrics and alerts when the limiter backend is unavailable.

Return HTTP 429 with a stable error code and, where appropriate, `Retry-After`.
