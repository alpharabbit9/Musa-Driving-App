import { z } from 'zod';

/**
 * Bounded page-number pagination (API_DESIGN §5).
 *
 * Security rule: the caller's authorisation filter is part of `where`, and the same `where` is
 * used for both the count and the page query. Records the caller may not see are therefore
 * never counted, skipped over or returned. `findPage` makes that the only way to paginate.
 */

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/** Query-string schema: `?page=2&pageSize=50`. Strings are coerced; out-of-range is a 400. */
export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

export type PageQuery = z.infer<typeof pageQuerySchema>;

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Page<T> {
  items: T[];
  meta: PageMeta;
}

/** Prisma `skip`/`take` for a page. */
export function toSkipTake(query: PageQuery): { skip: number; take: number } {
  return { skip: (query.page - 1) * query.pageSize, take: query.pageSize };
}

/**
 * Runs the count and the page query with the SAME authorised filter.
 *
 * Usage:
 *   const page = await findPage(query, visibleMeetingsWhere(auth), {
 *     count: (where) => db.meeting.count({ where }),
 *     find: (where, skip, take) => db.meeting.findMany({ where, skip, take, orderBy }),
 *   });
 */
export async function findPage<T, W>(
  query: PageQuery,
  authorisedWhere: W,
  run: {
    count: (where: W) => Promise<number>;
    find: (where: W, skip: number, take: number) => Promise<T[]>;
  },
): Promise<Page<T>> {
  const { skip, take } = toSkipTake(query);
  const [total, items] = await Promise.all([
    run.count(authorisedWhere),
    run.find(authorisedWhere, skip, take),
  ]);
  return {
    items,
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    },
  };
}

/**
 * Allowlisted sorting: `?sort=-startsAt` means descending startsAt. Unknown fields are a 400,
 * so clients cannot sort (and so probe) by columns that are not meant to be exposed.
 */
export function sortQuerySchema<const F extends readonly [string, ...string[]]>(
  fields: F,
  fallback: `${'' | '-'}${F[number]}`,
) {
  const allowed = new Set<string>(fields);
  return z
    .string()
    .default(fallback)
    .refine((value) => allowed.has(value.replace(/^-/, '')), {
      error: `sort must be one of: ${fields.join(', ')} (prefix with - for descending)`,
    })
    .transform((value): { field: F[number]; direction: 'asc' | 'desc' } => {
      const descending = value.startsWith('-');
      // Safe: the refine above only lets allowlisted field names through.
      const field = (descending ? value.slice(1) : value) as F[number];
      return { field, direction: descending ? 'desc' : 'asc' };
    });
}
