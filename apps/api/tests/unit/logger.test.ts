import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/infrastructure/logger/logger.js';

function captureLogger() {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const logger = createLogger(
    { LOG_LEVEL: 'info', LOG_PRETTY: false, SERVICE_NAME: 'test', NODE_ENV: 'test' },
    { destination },
  );
  return { logger, lines };
}

describe('logger redaction', () => {
  it('redacts sensitive fields at the top level and one level deep', () => {
    const { logger, lines } = captureLogger();
    logger.info(
      {
        phone: '+447700900123',
        otp: '123456',
        body: { refreshToken: 'rt-secret', joinCode: 'JOIN-SECRET', name: 'Sam' },
      },
      'test',
    );
    const output = lines.join('');
    expect(output).not.toContain('+447700900123');
    expect(output).not.toContain('123456');
    expect(output).not.toContain('rt-secret');
    expect(output).not.toContain('JOIN-SECRET');
    expect(output).toContain('[REDACTED]');
    expect(output).toContain('Sam');
  });

  it('drops PostgreSQL row details from logged errors but keeps the constraint name', () => {
    const { logger, lines } = captureLogger();
    const err = Object.assign(new Error('Database error. Code: `23514`.'), {
      code: 'P2039',
      meta: {
        driverAdapterError: {
          cause: {
            originalMessage: 'violates check constraint "users_phone_e164_format_ck"',
            detail: 'Failing row contains (01a2, +447700900123, Sam Taylor, ACTIVE).',
          },
        },
      },
    });
    logger.error({ err }, 'Unhandled error');
    const output = lines.join('');
    expect(output).not.toContain('+447700900123');
    expect(output).not.toContain('Sam Taylor');
    expect(output).toContain('users_phone_e164_format_ck');
    expect(output).toContain('P2039');
  });

  it('redacts authorization and cookie headers', () => {
    const { logger, lines } = captureLogger();
    logger.info({ req: { headers: { authorization: 'Bearer abc.def', cookie: 'sid=xyz' } } });
    const output = lines.join('');
    expect(output).not.toContain('abc.def');
    expect(output).not.toContain('sid=xyz');
  });
});
