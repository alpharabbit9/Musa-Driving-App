import {
  bearerSecurity,
  envelope,
  errorResponse,
  errorResponses,
  registry,
} from '../../openapi/registry.js';
import { z } from 'zod';
import { isoDateTime, ProfileSchema, profileUpdateBody } from '../auth/auth.schemas.js';
import { photoConfirmBody, photoUploadBody } from './profile-photo.service.js';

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

/** The photo routes are also open to an applicant waiting for approval. */
const photoCommon = {
  ...common,
  403: errorResponse('The account is rejected, suspended or deactivated', [
    'ACCOUNT_REJECTED',
    'ACCOUNT_SUSPENDED',
    'ACCOUNT_DEACTIVATED',
  ]),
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

const PhotoUploadSchema = z
  .object({
    fileId: z.uuid(),
    upload: z.object({
      url: z.url().meta({ description: 'Signed URL. PUT the file bytes here.' }),
      method: z.literal('PUT'),
      headers: z
        .record(z.string(), z.string())
        .meta({ description: 'Send exactly these headers: they are part of the signature.' }),
      expiresAt: isoDateTime,
    }),
  })
  .meta({ id: 'PhotoUpload' });

registry.registerPath({
  method: 'post',
  path: '/api/v1/users/me/photo/upload-url',
  tags,
  summary: 'Start a profile photo upload',
  description:
    'Returns a signed URL for exactly this type and size (up to 2 MB), valid for 10 minutes. ' +
    'Upload the bytes there, then call PUT /users/me/photo with the file id. ' +
    'Also open to an applicant waiting for approval (any session), so they can add a photo ' +
    'while signing up.',
  security: bearerSecurity,
  request: { body: json(photoUploadBody) },
  responses: {
    201: { description: 'Upload URL', ...json(envelope(PhotoUploadSchema)) },
    400: errorResponse('Wrong type or too big', ['VALIDATION_ERROR']),
    503: errorResponse('Photos are not available (no storage configured)', ['SERVICE_UNAVAILABLE']),
    ...photoCommon,
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/v1/users/me/photo',
  tags,
  summary: 'Use an uploaded file as my profile photo',
  description:
    'Checks the stored file (present, the declared size, really a JPEG, PNG or WebP) and ' +
    'makes it the profile photo. The previous photo is deleted. Also open to an applicant ' +
    'waiting for approval.',
  security: bearerSecurity,
  request: { body: json(photoConfirmBody) },
  responses: {
    200: { description: 'Updated profile', ...json(envelope(ProfileSchema)) },
    404: errorResponse('No such upload', ['NOT_FOUND']),
    422: errorResponse('The file is missing or not an accepted photo', [
      'FILE_INVALID',
      'INVALID_STATE_TRANSITION',
    ]),
    ...photoCommon,
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/v1/users/me/photo',
  tags,
  summary: 'Remove my profile photo',
  description: 'Also open to an applicant waiting for approval.',
  security: bearerSecurity,
  responses: {
    200: { description: 'Updated profile', ...json(envelope(ProfileSchema)) },
    ...photoCommon,
  },
});
