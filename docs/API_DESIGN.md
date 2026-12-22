# API Design

**Style:** HTTPS REST API  
**Base path:** `/api/v1`  
**Validation:** Zod  
**Documentation:** OpenAPI 3.1

## 1. API principles

- Use resource-oriented URLs and standard HTTP methods.
- Validate every request body, query parameter and path parameter.
- Authenticate and authorize on the server.
- Keep controllers thin; services own business rules.
- Use consistent success and error envelopes.
- Include a request ID in logs and error responses.
- Paginate collection endpoints.
- Use UTC ISO-8601 timestamps.
- Avoid exposing sequential database IDs.
- Do not return OTPs, token hashes, join-code hashes or internal secrets.
- Version breaking changes under a new API version.

## 2. Suggested response envelope

Success:

```json
{
  "data": {},
  "meta": {
    "requestId": "req_..."
  }
}
```

Paginated response:

```json
{
  "data": [],
  "meta": {
    "requestId": "req_...",
    "page": 1,
    "pageSize": 20,
    "total": 100
  }
}
```

Error:

```json
{
  "error": {
    "code": "ACTIVE_SESSION_EXISTS",
    "message": "An active session already exists.",
    "details": null,
    "requestId": "req_..."
  }
}
```

Do not expose stack traces or sensitive internal details to clients.

## 3. Endpoint map

Website sessions (`/auth/web/*`) of people who aren't admins can use only the paths for joining and running a class; the rest answer 403. See [AUTHORIZATION.md §6](AUTHORIZATION.md).

### App version

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/app/versions` | Oldest app build allowed and store page, per platform. Older apps show only the update screen | Public: the app asks before sign-in |

### Authentication and registration

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| POST | `/auth/otp/request` | Request OTP | Public, rate-limited |
| POST | `/auth/otp/verify` | Verify OTP / complete registration | Public, rate-limited |
| GET | `/auth/registration-status` | Read own registration state | Verified limited session or scoped challenge |
| POST | `/auth/session/refresh` | Refresh session credentials | Valid refresh credential |
| POST | `/auth/logout` | Revoke current session | Authenticated |
| POST | `/auth/web/verify` | Join website: verify OTP. The refresh token goes into a cookie, never the body | Public, rate-limited, exact `Origin` + `X-Musa-Web: 1` |
| POST | `/auth/web/refresh` | Join website: new access token from the cookie | Session cookie, same two checks |
| POST | `/auth/web/logout` | Join website: end the session and clear the cookie | Same two checks |
| GET | `/auth/me` | Current user and role summary | Authenticated |
| DELETE | `/auth/me` | Delete your own account and personal data, for good. Staff: 422 `ERASE_NOT_ALLOWED` | Student, or waiting for approval |

### Student and user management

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/users/me` | Read own profile | Active user |
| PATCH | `/users/me` | Update allowed profile fields | Active user |
| POST | `/users/me/photo/upload-url` | Start a profile photo upload (signed PUT link) | Active user, or waiting for approval |
| PUT | `/users/me/photo` | Use the uploaded file as the profile photo | Active user, or waiting for approval |
| DELETE | `/users/me/photo` | Remove the profile photo | Active user, or waiting for approval |
| GET | `/admin/registrations` | List pending registrations | Admin |
| POST | `/admin/registrations/:userId/approve` | Approve student | Admin |
| POST | `/admin/registrations/:userId/reject` | Reject student | Admin |
| POST | `/admin/users/:userId/suspend` | Suspend account | Admin |
| POST | `/admin/users/:userId/reactivate` | Reactivate account, if policy allows | Admin |

### Courses, groups and assignments

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/courses` | List visible courses | Active user |
| POST | `/courses` | Create course | Admin |
| GET | `/groups` | List groups visible to caller | Active user |
| POST | `/groups` | Create group | Admin |
| POST | `/groups/:groupId/enrollments` | Enroll student | Admin |
| GET | `/groups/:groupId/enrollments` | List group enrollments | Admin / assigned instructor |
| POST | `/groups/:groupId/instructors` | Assign instructor | Admin |

### Meetings and access

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/meetings` | List meetings visible to caller | Active user |
| POST | `/meetings` | Create meeting | Admin / authorized instructor |
| GET | `/meetings/:meetingId` | Read meeting details | Authorized user |
| PATCH | `/meetings/:meetingId` | Update meeting | Authorized manager |
| POST | `/meetings/:meetingId/cancel` | Cancel meeting | Authorized manager |
| POST | `/meetings/:meetingId/join-codes` | Create/rotate join code | Admin |
| GET | `/meetings/:meetingId/join-code` | Show the active code and its link again | Host or admin |
| POST | `/meetings/join-by-code` | Find a class by its code alone, then the same checks as joining | Active user, rate-limited |
| POST | `/meetings/:meetingId/join` | Validate access and obtain LiveKit credentials | Active user |
| POST | `/meetings/:meetingId/join-codes/revoke` | Revoke the class's code | Admin |

The join endpoint accepts the join code over HTTPS but must never trust a client-supplied LiveKit room or participant identity.

### Host controls (Phase 11)

For the class's hosts (its group's instructors) and admins, while the class is live. Each change is
audited. A host can't be a target. If LiveKit doesn't answer, the rule is already saved and the
reply is `503`; sending the same request again is safe.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/meetings/:meetingId/controls` | Lock state, blocks and removed students |
| POST | `/meetings/:meetingId/lock`, `/unlock` | Stop or allow new joins |
| POST | `/meetings/:meetingId/mute-all` | Mute every student once |
| POST | `/meetings/:meetingId/participants/:userId/mute` | Mute one student once |
| PATCH | `/meetings/:meetingId/participants/:userId/permissions` | Block or allow mic, camera or screen share for the rest of the class |
| POST | `/meetings/:meetingId/participants/:userId/remove` | Remove; `ban: true` also keeps them out of this class |
| POST | `/meetings/:meetingId/participants/:userId/unban` | Let them back in |

### Attendance

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/attendance/meetings` | Classes with attendance totals | Admin / instructor (own groups) |
| GET | `/attendance/students/:userId` | A student's history | Admin / instructor (classes of own groups) |
| GET | `/meetings/:meetingId/attendance` | View meeting attendance | Admin / authorized instructor |
| GET | `/meetings/:meetingId/attendance/:userId` | One student's joins, leaves and result | Admin / authorized instructor |
| GET | `/users/me/attendance` | View own attendance | Active user |
| POST | `/webhooks/livekit` | Receive signed LiveKit events | Provider-authenticated webhook |
| POST | `/admin/attendance` | Add a missing time, with a reason (audited) | Admin |
| POST | `/admin/attendance/:attendanceId/correction` | Change a time, with a reason (audited) | Admin |

### Notifications

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/notifications` | List own notifications | Active user |
| POST | `/notifications/:notificationId/read` | Mark own notification read | Active user |

## 4. HTTP status guidance

| Status | Meaning |
|---|---|
| 200 | Successful read/update/action |
| 201 | Resource created |
| 202 | Accepted for asynchronous processing |
| 204 | Successful operation with no response body |
| 400 | Malformed or invalid request |
| 401 | Missing/invalid authentication |
| 403 | Authenticated but not permitted |
| 404 | Resource not found or intentionally concealed |
| 409 | State conflict, e.g. active session exists |
| 422 | Semantically invalid operation |
| 429 | Rate limit exceeded |
| 500 | Unexpected server error |
| 503 | Dependency temporarily unavailable |

## 5. Pagination and filtering

Use bounded pagination, for example `page` and `pageSize`, with a server-defined maximum. For large or frequently changing datasets, prefer cursor pagination. Allowlist sortable fields. Apply authorization filters before pagination so records from another group/user are never exposed.

## 6. Idempotency

Use idempotency keys for client-retried operations that create high-impact resources where duplicate creation would be harmful. Webhook event deduplication is mandatory and uses provider event identity. Admin approval/rejection endpoints should validate current state and avoid duplicate side effects.

## 7. OpenAPI contract

Generate and publish an OpenAPI 3.1 specification from the route schemas or maintain it alongside implementation. CI should detect unintended breaking changes. Document authentication requirements, error codes, pagination and webhook security.
