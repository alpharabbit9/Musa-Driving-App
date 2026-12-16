import {
  bearerSecurity,
  envelope,
  errorResponse,
  errorResponses,
  registry,
} from '../../openapi/registry.js';
import {
  MeSchema,
  OtpChallengeSchema,
  otpRequestBody,
  otpVerifyBody,
  refreshBody,
  RegistrationStatusSchema,
  registrationUpdateBody,
  SignInSchema,
  TokensSchema,
  webVerifyBody,
  WebSessionSchema,
  WebSignInSchema,
} from './auth.schemas.js';

/** OpenAPI paths for /api/v1/auth (imported for its side effects by openapi/document.ts). */

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const tags = ['Auth'];
const signedOut = errorResponse('Not signed in, or the session has ended', [
  'UNAUTHENTICATED',
  'TOKEN_INVALID',
  'TOKEN_EXPIRED',
  'SESSION_REVOKED',
  'SESSION_EXPIRED',
]);
const rateLimited = errorResponse('Too many requests; wait for Retry-After seconds', [
  'RATE_LIMITED',
]);

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/otp/request',
  tags,
  summary: 'Send a sign-in code by text message',
  description:
    'Normalises the number (UK by default) and texts a 6-digit code. The answer is the same ' +
    'whether or not an account exists. Only the newest code for a number works.',
  request: { body: json(otpRequestBody) },
  responses: {
    200: { description: 'Code sent', ...json(envelope(OtpChallengeSchema)) },
    400: errorResponse('Invalid number', ['PHONE_INVALID', 'VALIDATION_ERROR']),
    429: errorResponse('Too many codes, or asked again too soon', ['RATE_LIMITED']),
    503: errorResponse('The code could not be sent', ['SERVICE_UNAVAILABLE']),
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/otp/verify',
  tags,
  summary: 'Check the code and sign in (or register)',
  description:
    'A new number is registered as a student waiting for approval and gets a STATUS_ONLY ' +
    'session. An active account gets a FULL session, unless it is already signed in on ' +
    'another device (409 ACTIVE_SESSION_EXISTS; only an admin can end that session) or on the ' +
    'join website within the last 30 minutes (details.signedInOn says which). ' +
    'Rejected, suspended and deactivated accounts get no session.',
  request: { body: json(otpVerifyBody) },
  responses: {
    200: { description: 'Signed in', ...json(envelope(SignInSchema)) },
    400: errorResponse('Wrong, expired or used code', [
      'OTP_INVALID',
      'OTP_EXPIRED',
      'OTP_ATTEMPTS_EXCEEDED',
      'VALIDATION_ERROR',
    ]),
    403: errorResponse('The account cannot sign in; details.reason may explain why', [
      'ACCOUNT_REJECTED',
      'ACCOUNT_SUSPENDED',
      'ACCOUNT_DEACTIVATED',
    ]),
    409: errorResponse('Already signed in on another device', ['ACTIVE_SESSION_EXISTS']),
    429: rateLimited,
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/session/refresh',
  tags,
  summary: 'Swap the refresh token for new tokens',
  description:
    'Rotates the refresh token. Using an old refresh token again signs the session out ' +
    '(reuse detection). Call it from one place at a time (single-flight).',
  request: { body: json(refreshBody) },
  responses: {
    200: { description: 'New tokens', ...json(envelope(TokensSchema)) },
    401: errorResponse('The session has ended; details.reason says why when known', [
      'SESSION_REVOKED',
      'SESSION_EXPIRED',
    ]),
    403: errorResponse('The account is no longer allowed to sign in', [
      'ACCOUNT_REJECTED',
      'ACCOUNT_SUSPENDED',
      'ACCOUNT_DEACTIVATED',
    ]),
    429: rateLimited,
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/logout',
  tags,
  summary: 'Sign out this session',
  description: 'Revokes the session on the server. The app should clear its stored tokens.',
  security: bearerSecurity,
  responses: {
    204: { description: 'Signed out' },
    401: signedOut,
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/auth/me',
  tags,
  summary: 'The signed-in account, its roles and the session scope',
  security: bearerSecurity,
  responses: {
    200: { description: 'Current account', ...json(envelope(MeSchema)) },
    401: signedOut,
    403: errorResponse('The account is blocked', [
      'ACCOUNT_REJECTED',
      'ACCOUNT_SUSPENDED',
      'ACCOUNT_DEACTIVATED',
    ]),
    429: rateLimited,
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/v1/auth/me',
  tags,
  summary: 'Delete my account (students and applicants)',
  description:
    'Signs the person out, removes them from any live class and their groups, and erases their ' +
    'name, number, photo, devices and notifications. Attendance stays against an anonymous ' +
    "record. Can't be undone; the number can register again as a new account. Works with a " +
    'STATUS_ONLY session.',
  security: bearerSecurity,
  responses: {
    204: { description: 'Deleted' },
    401: signedOut,
    422: errorResponse('An instructor or admin account: the school closes it', [
      'ERASE_NOT_ALLOWED',
    ]),
    429: rateLimited,
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/auth/registration-status',
  tags,
  summary: 'Where my registration stands',
  description: 'For the waiting screen. Works with a STATUS_ONLY session.',
  security: bearerSecurity,
  responses: {
    200: { description: 'Registration status', ...json(envelope(RegistrationStatusSchema)) },
    401: signedOut,
    429: rateLimited,
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/auth/registration',
  tags,
  summary: 'Give my name while I wait for approval',
  security: bearerSecurity,
  request: { body: json(registrationUpdateBody) },
  responses: {
    200: { description: 'Updated', ...json(envelope(RegistrationStatusSchema)) },
    400: errorResponse('Invalid name', ['VALIDATION_ERROR']),
    401: signedOut,
    422: errorResponse('Already reviewed', ['INVALID_STATE_TRANSITION']),
    429: rateLimited,
    ...errorResponses,
  },
});

// The join website (Phase 13). Its refresh token travels only in an HttpOnly cookie.

const websiteOnly = errorResponse('Not called from the join website', ['ORIGIN_NOT_ALLOWED']);
const webRules =
  'Only for the join website: needs its exact Origin and the header `X-Musa-Web: 1`. ';

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/web/verify',
  tags,
  summary: 'Website: check the code and sign in (or register)',
  description:
    webRules +
    'The same rules as /auth/otp/verify. The 14-day refresh token is set as an HttpOnly, Secure, ' +
    'SameSite=Strict cookie and never appears in the answer.',
  request: { body: json(webVerifyBody) },
  responses: {
    200: { description: 'Signed in; sets the session cookie', ...json(envelope(WebSignInSchema)) },
    400: errorResponse('Wrong, expired or used code', [
      'OTP_INVALID',
      'OTP_EXPIRED',
      'OTP_ATTEMPTS_EXCEEDED',
      'VALIDATION_ERROR',
    ]),
    403: errorResponse('Not the website, or the account cannot sign in', [
      'ORIGIN_NOT_ALLOWED',
      'ACCOUNT_REJECTED',
      'ACCOUNT_SUSPENDED',
      'ACCOUNT_DEACTIVATED',
    ]),
    409: errorResponse('Already signed in; details.signedInOn is APP or WEB', [
      'ACTIVE_SESSION_EXISTS',
    ]),
    429: rateLimited,
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/web/refresh',
  tags,
  summary: 'Website: a new access token for the session cookie',
  description:
    webRules +
    'The cookie is not rotated, so several tabs can call this. Call it on page load and every ' +
    'few minutes while the page is open: after 30 minutes without it, signing in elsewhere ' +
    'replaces this session.',
  responses: {
    200: { description: 'A new access token', ...json(envelope(WebSessionSchema)) },
    401: errorResponse('No cookie, or the session has ended (the cookie is cleared)', [
      'UNAUTHENTICATED',
      'SESSION_REVOKED',
      'SESSION_EXPIRED',
    ]),
    403: errorResponse('Not the website, or the account is blocked', [
      'ORIGIN_NOT_ALLOWED',
      'ACCOUNT_REJECTED',
      'ACCOUNT_SUSPENDED',
      'ACCOUNT_DEACTIVATED',
    ]),
    429: rateLimited,
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/web/logout',
  tags,
  summary: 'Website: sign out and clear the cookie',
  description: webRules + 'Works without an access token. Safe to call twice.',
  responses: {
    204: { description: 'Signed out' },
    403: websiteOnly,
    ...errorResponses,
  },
});
