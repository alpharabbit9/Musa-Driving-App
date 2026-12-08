import {
  bearerSecurity,
  envelope,
  errorResponse,
  errorResponses,
  registry,
} from '../../openapi/registry.js';
import { ProfileSchema, profileUpdateBody } from '../auth/auth.schemas.js';

/** OpenAPI paths for /api/v1/users (imported for its side effects by openapi/document.ts). */

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const tags = ['Users'];
const common = {
  401: errorResponse('Not signed in, or the session has ended', [
    'UNAUTHENTICATED',
    'TOKEN_INVALID',
    'TOKEN_EXPIRED',
    'SESSION_REVOKED',
    'SESSION_EXPIRED',
  ]),
  403: errorResponse('The account is not active', [
    'ACCOUNT_PENDING_APPROVAL',
    'ACCOUNT_REJECTED',
    'ACCOUNT_SUSPENDED',
    'ACCOUNT_DEACTIVATED',
  ]),
  429: errorResponse('Too many requests', ['RATE_LIMITED']),
  ...errorResponses,
};

registry.registerPath({
  method: 'get',
  path: '/api/v1/users/me',
  tags,
  summary: 'My profile',
  security: bearerSecurity,
  responses: {
    200: { description: 'Profile', ...json(envelope(ProfileSchema)) },
    ...common,
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/users/me',
  tags,
  summary: 'Update my profile (name only)',
  security: bearerSecurity,
  request: { body: json(profileUpdateBody) },
  responses: {
    200: { description: 'Updated profile', ...json(envelope(ProfileSchema)) },
    400: errorResponse('Invalid or unknown field', ['VALIDATION_ERROR']),
    ...common,
  },
});
