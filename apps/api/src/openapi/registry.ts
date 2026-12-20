import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { ERROR_CATALOGUE, ERROR_CODES, type ErrorCode } from '../shared/errors/error-codes.js';

/**
 * Central OpenAPI registry. Each module registers its paths and schemas here;
 * the generated spec is the contract for the Flutter client (packages/api-contract).
 */
export const registry = new OpenAPIRegistry();

/**
 * Protected endpoints (Phase 3 onwards) declare `security: [{ [bearerAuth.name]: [] }]`.
 * The access token is a 15-minute JWT (ADR-006); `401 TOKEN_EXPIRED` means refresh and retry.
 */
export const bearerAuth = registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
  description:
    'Access token from sign-in or refresh. Every request also checks the server-side session, ' +
    'so sign-out and admin revocation apply immediately.',
});

/** Every code a client can receive, with its usual status (src/shared/errors/error-codes.ts). */
export const ErrorCodeSchema = z.enum(ERROR_CODES as [ErrorCode, ...ErrorCode[]]).meta({
  id: 'ErrorCode',
  description: ERROR_CODES.map(
    (code) =>
      `- \`${code}\` (${ERROR_CATALOGUE[code].status}): ${ERROR_CATALOGUE[code].description}`,
  ).join('\n'),
});

export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: ErrorCodeSchema,
      message: z.string().meta({ example: 'The request is invalid.' }),
      details: z.unknown().nullable(),
      requestId: z.string().meta({ example: 'req_3f2a9c0d8b7e4f6a9c1d2e3f4a5b6c7d' }),
    }),
  })
  .meta({ id: 'ErrorResponse' });

export const MetaSchema = z
  .object({ requestId: z.string() })
  .catchall(z.unknown())
  .meta({ id: 'ResponseMeta' });

/** Wraps a data schema in the standard success envelope. */
export function envelope<T extends z.ZodType>(data: T) {
  return z.object({ data, meta: MetaSchema });
}

export const errorResponses = {
  500: {
    description: 'Unexpected server error',
    content: { 'application/json': { schema: ErrorResponseSchema } },
  },
} as const;

/**
 * One error response for `registerPath`. Name the codes a client should expect, e.g.
 * `409: errorResponse('Already signed in elsewhere', ['ACTIVE_SESSION_EXISTS'])`.
 */
export function errorResponse(description: string, codes: readonly ErrorCode[] = []) {
  return {
    description: codes.length > 0 ? `${description}. Codes: ${codes.join(', ')}.` : description,
    content: { 'application/json': { schema: ErrorResponseSchema } },
  };
}

/** `security` for endpoints that need an access token. */
export const bearerSecurity = [{ [bearerAuth.name]: [] }];

// Schemas with `.meta({ id })` become reusable components automatically when a path uses them.

/** Health endpoints */
const HealthSchema = z.object({ status: z.literal('ok') }).meta({ id: 'Health' });
const ReadySchema = z.object({ status: z.literal('ready') }).meta({ id: 'Ready' });

registry.registerPath({
  method: 'get',
  path: '/health',
  tags: ['System'],
  summary: 'Liveness check (does not touch the database)',
  responses: {
    200: {
      description: 'Process is alive',
      content: { 'application/json': { schema: envelope(HealthSchema) } },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/ready',
  tags: ['System'],
  summary: 'Readiness check (database and Redis)',
  responses: {
    200: {
      description: 'Ready to serve traffic',
      content: { 'application/json': { schema: envelope(ReadySchema) } },
    },
    503: {
      description: 'A dependency is unavailable',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});

export function generateOpenApiDocument() {
  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Musa Driving Theory Training Center API',
      version: '0.1.0',
      description:
        'REST API for the Musa Driving Theory Training Center app. Business endpoints live under /api/v1. ' +
        'Errors use the envelope `{ error: { code, message, details, requestId } }`.',
    },
    servers: [{ url: '/' }],
  });
}
