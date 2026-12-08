# Authentication

**Method:** Phone number + OTP  
**Session policy:** One active session per user across web and mobile

## 1. Authentication versus approval

OTP verification proves that the person can receive messages at a phone number. It does not establish that the person is an approved student.

A successful first registration creates or advances an account to `PENDING_APPROVAL`. Protected platform access is granted only after an administrator approves the account and it becomes `ACTIVE`.

## 2. Registration and OTP flow

```mermaid
flowchart TD
  A[User enters phone number] --> B[Normalize to E.164]
  B --> C[Apply phone and IP rate limits]
  C --> D[Check registration/account policy]
  D --> E[Generate cryptographically secure OTP]
  E --> F[Store OTP hash and expiry]
  F --> G[Send OTP through SMS provider]
  G --> H[User submits OTP]
  H --> I[Verify hash, expiry and attempts]
  I --> J{Valid?}
  J -- No --> K[Reject and record attempt]
  J -- Yes --> L[Consume challenge]
  L --> M[Create or update PENDING_APPROVAL account]
  M --> N[Return registration-pending result]
```

For an already active account, a verified login proceeds to session checks. For a pending account, the user may only access the limited registration-status experience.

## 3. OTP security requirements

- Generate OTPs using a cryptographically secure random generator.
- Store only a keyed hash or appropriately protected hash; do not store plaintext OTPs.
- Use a short configurable expiry.
- Limit attempts per challenge.
- Enforce resend cooldowns and per-phone/per-IP request limits.
- Consume the challenge atomically after successful verification.
- Prevent replay and reuse.
- Never log OTP values.
- Use generic responses where revealing account existence creates a privacy risk.
- Do not allow an OTP challenge to be used for a different phone number or purpose.
- Protect SMS-provider credentials as deployment secrets.

## 4. Account-state behavior

| Account state | OTP verification | Protected platform access |
|---|---|---|
| No account | May initiate registration | No |
| `PENDING_APPROVAL` | May verify registration/login identity | No; status-only access |
| `ACTIVE` | May authenticate | Yes, subject to session policy |
| `REJECTED` | Do not grant protected access | No |
| `SUSPENDED` | Do not grant protected access | No |
| `DEACTIVATED` | Do not grant protected access | No |

Define a deliberate reapplication/review process if rejected users may register again.

## 5. Session model

Use a short-lived access credential and a longer-lived rotating refresh credential. Store only a hash of the refresh token in PostgreSQL.

- Web: secure, HttpOnly, SameSite cookie strategy.
- Flutter: platform secure storage for credentials.
- Server: session record with user ID, token hash, expiry, revocation timestamp and device metadata.

The exact access and refresh lifetimes must be configurable and approved before release.

## 6. One active session policy

**Confirmed policy:** A second login is rejected until the existing session has been logged out or otherwise becomes invalid through an explicit administrative/security action.

Do not silently revoke the first session to allow the second login.

Implementation requirements:

- Enforce one active session per user in PostgreSQL, not only in application memory.
- Make session creation atomic to prevent concurrent login races.
- Return a stable error such as `ACTIVE_SESSION_EXISTS`.
- Provide an authenticated logout-current-session operation.
- Support administrator revocation and account suspension.
- Reject revoked or expired refresh tokens.
- Detect refresh-token reuse after rotation and revoke the affected session according to the security policy.
- If the device is lost, provide a secure recovery/support process to revoke its session.

A device record is useful for displaying session context, but the session record is the authority.

## 7. Web and mobile security

### Web

- Prefer Secure, HttpOnly and appropriately configured SameSite cookies.
- Protect cookie-authenticated state-changing requests against CSRF.
- Restrict CORS to exact trusted origins.
- Never store long-lived refresh tokens in `localStorage`.

### Flutter

- Store credentials in iOS Keychain / Android Keystore-backed secure storage.
- Avoid logging credentials.
- Clear local credentials on logout and handle server-side revocation responses.

## 8. Logout and revocation

Logout must revoke the server-side session, not merely delete a client-side token. Account suspension, deactivation and relevant security actions must invalidate the active session. A revoked session must no longer obtain refreshed access or meeting tokens.

## 9. Authentication endpoints

See `API_DESIGN.md` for the proposed endpoint contract. OTP request/verification endpoints must have stricter rate limits than ordinary API endpoints.
