import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import type { Env } from '../../config/env.js';

/**
 * Field paths that must never appear in logs (SECURITY.md §3, SYSTEM_ARCHITECTURE §10).
 * Covers request headers, common body fields and nested objects one level deep.
 */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-refresh-token"]',
  'res.headers["set-cookie"]',
  '*.phone',
  '*.phoneE164',
  '*.otp',
  '*.code',
  '*.joinCode',
  '*.accessToken',
  '*.refreshToken',
  '*.token',
  '*.password',
  '*.secret',
  'phone',
  'phoneE164',
  'otp',
  'code',
  'joinCode',
  'accessToken',
  'refreshToken',
  'token',
  'password',
  'secret',
];

export type AppLogger = Logger;

/** Keys whose values carry row data. PostgreSQL's DETAIL repeats the offending row or key. */
const ROW_DATA_KEYS = new Set(['detail']);

function withoutRowData(value: unknown, depth: number): unknown {
  if (depth > 8 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => withoutRowData(item, depth + 1));
  const copy: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    copy[key] = ROW_DATA_KEYS.has(key) ? '[REDACTED]' : withoutRowData(inner, depth + 1);
  }
  return copy;
}

/**
 * Error serializer. Prisma database errors include PostgreSQL's DETAIL, which repeats the
 * rejected row (phone numbers, names) or key values; that never reaches the logs.
 */
export function serializeError(err: unknown): unknown {
  if (!(err instanceof Error)) return err;
  const serialized = withoutRowData(pino.stdSerializers.err(err), 0) as Record<string, unknown>;
  // `code` is redacted everywhere (it may be a join code), but Prisma (P2002) and Node
  // (ECONNREFUSED) error codes are safe and essential for debugging: keep them as errorCode.
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && SAFE_ERROR_CODE.test(code)) {
    serialized['errorCode'] = code;
  }
  return serialized;
}

const SAFE_ERROR_CODE = /^(P\d{4}|E[A-Z0-9_]{2,40})$/;

export function createLogger(
  env: Pick<Env, 'LOG_LEVEL' | 'LOG_PRETTY' | 'SERVICE_NAME' | 'NODE_ENV'>,
  extra?: { process?: string; destination?: DestinationStream },
): AppLogger {
  const options: LoggerOptions = {
    level: env.LOG_LEVEL,
    base: { service: env.SERVICE_NAME, env: env.NODE_ENV, process: extra?.process ?? 'api' },
    redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
    serializers: { err: serializeError },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  if (extra?.destination) {
    return pino(options, extra.destination);
  }
  if (env.LOG_PRETTY) {
    return pino({
      ...options,
      transport: {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
      },
    });
  }
  return pino(options);
}
