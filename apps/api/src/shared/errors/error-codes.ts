/**
 * Stable, machine-readable error codes returned in `error.code`.
 * Clients (Flutter, later the website) branch on these, never on messages.
 * Add new codes to the catalogue below as modules are built; never rename or remove one.
 */

interface ErrorCodeEntry {
  /** The HTTP status this code is normally sent with. */
  status: number;
  /** What it means, for the OpenAPI contract and the app team. */
  description: string;
}

export const ERROR_CATALOGUE = {
  // Request shape ------------------------------------------------------------------------------
  VALIDATION_ERROR: { status: 400, description: 'A field is missing or invalid; see details.' },
  MALFORMED_JSON: { status: 400, description: 'The request body is not valid JSON.' },
  PAYLOAD_TOO_LARGE: { status: 413, description: 'The request body is over the size limit.' },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, description: 'Unsupported body encoding or charset.' },
  PHONE_INVALID: {
    status: 400,
    description:
      'Not a valid phone number. UK numbers can omit +44; others need their country code.',
  },

  // Sign-in codes (400) ------------------------------------------------------------------------
  OTP_INVALID: {
    status: 400,
    description: 'The code is wrong. details.attemptsRemaining says how many tries are left.',
  },
  OTP_EXPIRED: {
    status: 400,
    description: 'The code has expired, was already used, or a newer code replaced it.',
  },
  OTP_ATTEMPTS_EXCEEDED: {
    status: 400,
    description: 'Too many wrong codes. Request a new code.',
  },

  // Authentication (401) -------------------------------------------------------------------------
  UNAUTHENTICATED: { status: 401, description: 'No access token was sent.' },
  TOKEN_INVALID: { status: 401, description: 'The access token is malformed or forged.' },
  TOKEN_EXPIRED: {
    status: 401,
    description: 'The access token has expired; refresh the session and retry once.',
  },
  SESSION_REVOKED: {
    status: 401,
    description:
      'The session was signed out, revoked by an admin or ended for security. Sign in again.',
  },
  SESSION_EXPIRED: { status: 401, description: 'The session has expired. Sign in again.' },

  // Account state (403) --------------------------------------------------------------------------
  ACCOUNT_PENDING_APPROVAL: {
    status: 403,
    description: 'The account is waiting for an admin to approve it.',
  },
  ACCOUNT_REJECTED: { status: 403, description: 'The registration was rejected.' },
  ACCOUNT_SUSPENDED: { status: 403, description: 'The account is suspended by an admin.' },
  ACCOUNT_DEACTIVATED: { status: 403, description: 'The account is deactivated.' },

  // Authorisation ----------------------------------------------------------------------------
  FORBIDDEN: { status: 403, description: 'Signed in, but not allowed to do this.' },
  NOT_FOUND: {
    status: 404,
    description: 'The resource does not exist, or the caller is not allowed to know it exists.',
  },
  JOIN_CODE_UNKNOWN: {
    status: 404,
    description:
      'No class uses this join code now: it is wrong, or was replaced or revoked. The answer is ' +
      'the same in every case.',
  },
  ROUTE_NOT_FOUND: { status: 404, description: 'No endpoint at this path.' },
  ORIGIN_NOT_ALLOWED: { status: 403, description: 'The browser origin is not on the allowlist.' },

  // State ------------------------------------------------------------------------------------
  CONFLICT: { status: 409, description: 'The request conflicts with the current state.' },
  ACTIVE_SESSION_EXISTS: {
    status: 409,
    description:
      'The account is already signed in somewhere else. details.signedInOn says where: APP (only ' +
      'an admin can sign it out, plan.md D4) or WEB (sign out there, or wait 30 minutes after ' +
      'closing the page).',
  },
  ALREADY_EXISTS: { status: 409, description: 'A record with the same unique value exists.' },
  UNPROCESSABLE: { status: 422, description: 'The request is valid but cannot be applied.' },
  INVALID_STATE_TRANSITION: {
    status: 422,
    description:
      'The resource is not in a state that allows this action. details.from and details.to ' +
      'name the states for account status changes.',
  },
  SELF_ACTION_NOT_ALLOWED: {
    status: 422,
    description:
      "Admins can't suspend or deactivate their own account, remove their own admin role, or " +
      'revoke the session they are using. Another admin must do it (or sign out instead).',
  },
  FILE_INVALID: {
    status: 422,
    description:
      'The uploaded file is missing, not the declared size, or not an accepted image type.',
  },
  ERASE_NOT_ALLOWED: {
    status: 422,
    description:
      'Personal data can only be erased from a deactivated or rejected account, and never ' +
      "from the caller's own.",
  },
  LAST_ADMIN: {
    status: 422,
    description: 'The platform must keep at least one active admin.',
  },

  // Availability -----------------------------------------------------------------------------
  RATE_LIMITED: {
    status: 429,
    description: 'Too many requests. Wait for the number of seconds in Retry-After.',
  },
  SERVICE_UNAVAILABLE: {
    status: 503,
    description: 'A dependency is temporarily unavailable. Retry shortly.',
  },
  INTERNAL_ERROR: { status: 500, description: 'Unexpected server error. Quote the requestId.' },
} as const satisfies Record<string, ErrorCodeEntry>;

export type ErrorCode = keyof typeof ERROR_CATALOGUE;

/** `ErrorCode.X === 'X'`, so call sites read naturally and typos fail to compile. */
export const ErrorCode = Object.fromEntries(
  Object.keys(ERROR_CATALOGUE).map((code) => [code, code]),
) as { readonly [K in ErrorCode]: K };

export const ERROR_CODES = Object.keys(ERROR_CATALOGUE) as ErrorCode[];
