import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toAppError } from '../../src/middleware/error-handler.js';
import { ConflictError, RateLimitedError } from '../../src/shared/errors/app-error.js';

describe('toAppError', () => {
  it('passes AppErrors through unchanged', () => {
    const err = new ConflictError('An active session already exists.', 'ACTIVE_SESSION_EXISTS');
    expect(toAppError(err)).toBe(err);
  });

  it('maps Zod errors to VALIDATION_ERROR with field paths', () => {
    const schema = z.object({ title: z.string().min(3) });
    const result = schema.safeParse({ title: 'x' });
    expect(result.success).toBe(false);

    const appError = toAppError(result.error);

    expect(appError.status).toBe(400);
    expect(appError.code).toBe('VALIDATION_ERROR');
    expect(appError.details).toEqual([
      expect.objectContaining({ path: 'title', code: 'too_small' }),
    ]);
  });

  it('hides unexpected errors behind a generic 500', () => {
    const appError = toAppError(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    expect(appError.status).toBe(500);
    expect(appError.code).toBe('INTERNAL_ERROR');
    expect(appError.message).not.toContain('ECONNREFUSED');
  });

  it('adds Retry-After to rate-limit errors', () => {
    const err = new RateLimitedError(29.2);
    expect(err.status).toBe(429);
    expect(err.headers['Retry-After']).toBe('30');
  });
});
