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

## 7. Values in use

Set in `apps/api/src/config/rate-limits.ts`. Tested with a class of 150 ([CAPACITY.md](CAPACITY.md)).

| What | Per person, phone or code | Per internet address | If Redis is down |
| --- | --- | --- | --- |
| Asking for a sign-in code | 5 an hour, 10 a day per phone | **30 an hour** | Refused |
| Trying a code | 10 per code in 15 minutes; 15 an hour per phone | **60 an hour** | Refused |
| Refreshing a sign-in | 30 an hour | 2,000 an hour | Refused |
| Joining a class | 20 in 10 minutes per class; 60 an hour | 400 in 10 minutes | Refused |
| Wrong class codes | 5 in 15 minutes per class; 100 per class from everyone | – | Allowed |
| Joining with only a code | 30 in 10 minutes | 400 in 10 minutes | Refused |
| Codes that match no class | 10 in 15 minutes | 100 in 15 minutes | Refused |
| Website refreshing a sign-in | 120 an hour | 2,000 an hour | Refused |
| Waiting-for-approval check | 60 an hour | 600 an hour | Allowed |
| Admin actions | 300 in 5 minutes | 600 in 5 minutes | Allowed |
| Photo uploads | 10 an hour, 30 a day | – | Refused |
| Everything else | 600 in 5 minutes | 300 in 5 minutes, not signed in | Allowed |

**A whole room signing in for the first time.** On one Wi-Fi, the 31st person within an hour is told to try
later. The limit exists because every code is a paid text and a common target for fraud. For a launch
day, ask people to sign in at home or on mobile data, or raise both bold numbers for that day and deploy.
People already signed in are not affected.
