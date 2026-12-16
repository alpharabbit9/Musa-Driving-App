import { envelope, errorResponses, registry } from '../../openapi/registry.js';
import { AppVersionsSchema } from './app-version.schemas.js';

/** OpenAPI paths for /api/v1/app (imported for its side effects by openapi/document.ts). */

registry.registerPath({
  method: 'get',
  path: '/api/v1/app/versions',
  tags: ['App'],
  summary: 'The oldest app builds that may still be used',
  description:
    'Public. The app asks at launch and when it is opened again, and shows its update screen ' +
    'when its own build is older than minBuild.',
  responses: {
    200: {
      description: 'The versions',
      content: { 'application/json': { schema: envelope(AppVersionsSchema) } },
    },
    ...errorResponses,
  },
});
