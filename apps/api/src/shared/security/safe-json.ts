/**
 * Converts application objects into JSON that is safe to persist in audit logs, security
 * events and outbox payloads (SECURITY §3, BACKGROUND_JOBS §5).
 *
 * - Secret-bearing keys (hashes, tokens, codes, OTPs, passwords, secrets) become "[REDACTED]".
 * - Dates become ISO strings; bigint and Decimal-like values become strings.
 * - `undefined` and functions are dropped; nesting is bounded.
 */

export type SafeJson = string | number | boolean | null | SafeJson[] | { [key: string]: SafeJson };

export const REDACTED = '[REDACTED]';

/** Matches key names whose values must never be persisted outside their own table. */
const SECRET_KEY = /(hash|token|secret|password|passcode|otp|joincode)$/i;
const SECRET_EXACT = new Set(['code', 'authorization', 'cookie']);

export function isSecretKey(key: string): boolean {
  return SECRET_EXACT.has(key.toLowerCase()) || SECRET_KEY.test(key);
}

const MAX_DEPTH = 6;

export function toSafeJson(value: unknown, depth = 0): SafeJson | undefined {
  if (value === null) return null;
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value;
    case 'number':
      return Number.isFinite(value) ? value : null;
    case 'bigint':
      return value.toString();
    case 'undefined':
    case 'function':
    case 'symbol':
      return undefined;
    default:
      break;
  }
  if (depth >= MAX_DEPTH) return '[TRUNCATED]';
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map((item) => toSafeJson(item, depth + 1) ?? null);
  }
  // Prisma Decimal and similar value objects.
  if (isDecimalLike(value)) return value.toFixed();

  const result: Record<string, SafeJson> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (isSecretKey(key)) {
      if (inner !== undefined) result[key] = REDACTED;
      continue;
    }
    const safe = toSafeJson(inner, depth + 1);
    if (safe !== undefined) result[key] = safe;
  }
  return result;
}

function isDecimalLike(value: object): value is { toFixed(): string } {
  return 'toFixed' in value && typeof value.toFixed === 'function' && 'isZero' in value;
}

/** Lists secret-bearing key paths in `value`, e.g. ['data.joinCode']. Empty means clean. */
export function findSecretKeys(value: unknown, path = '', depth = 0): string[] {
  if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return [];
  const found: string[] = [];
  for (const [key, inner] of Object.entries(value)) {
    const here = path ? `${path}.${key}` : key;
    if (isSecretKey(key)) found.push(here);
    found.push(...findSecretKeys(inner, here, depth + 1));
  }
  return found;
}
