import type { Response } from 'express';
import type { Page } from './pagination.js';

/** Success envelope (API_DESIGN §2): `{ data, meta: { requestId, ... } }`. */
export function sendData(
  res: Response,
  data: unknown,
  options: { status?: number; meta?: Record<string, unknown> } = {},
): void {
  res.status(options.status ?? 200).json({
    data,
    meta: { requestId: res.locals.requestId as string, ...options.meta },
  });
}

/** Paginated success envelope: `{ data: [...], meta: { requestId, page, pageSize, total, totalPages } }`. */
export function sendPage(res: Response, page: Page<unknown>): void {
  sendData(res, page.items, { meta: { ...page.meta } });
}

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    details: unknown;
    requestId: string;
  };
}
