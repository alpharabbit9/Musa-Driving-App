import type { Request } from 'express';
import type { z } from 'zod';

/**
 * Validates part of a request against a Zod schema and returns the parsed value.
 * Throws a ZodError on failure, which the error handler turns into a 400 VALIDATION_ERROR.
 *
 * Usage in a controller:
 *   const body = parseRequest(req, 'body', createMeetingSchema);
 */
export function parseRequest<S extends z.ZodType>(
  req: Request,
  part: 'body' | 'query' | 'params',
  schema: S,
): z.infer<S> {
  return schema.parse(req[part]);
}
