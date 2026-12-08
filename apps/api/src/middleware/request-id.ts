import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Accept a caller-supplied ID only if it is short and safe to log; otherwise generate one. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function generateRequestId(): string {
  return `req_${randomUUID().replaceAll('-', '')}`;
}

/**
 * Assigns every request an ID, exposes it as `res.locals.requestId` and echoes it in the
 * `x-request-id` response header so clients can quote it when reporting a problem.
 */
export function requestId(): RequestHandler {
  return (req, res, next) => {
    const incoming = req.get(REQUEST_ID_HEADER);
    const id = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : generateRequestId();
    res.locals.requestId = id;
    res.setHeader(REQUEST_ID_HEADER, id);
    next();
  };
}
