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
    'another device (409 ACTIVE_SESSION_EXISTS; only an admin can end that session). ' +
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
