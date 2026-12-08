import { describe, expect, it } from 'vitest';
import { EnvValidationError, loadEnv } from '../../src/config/env.js';

const valid = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  ACCESS_TOKEN_SECRET: 'a'.repeat(32),
  IDENTIFIER_HASH_SECRET: 'b'.repeat(32),
};

describe('loadEnv', () => {
  it('applies safe defaults', () => {
    const env = loadEnv(valid);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.APP_TIMEZONE).toBe('Europe/London');
    expect(env.TRUST_PROXY_HOPS).toBe(0);
    expect(env.CORS_ALLOWED_ORIGINS).toEqual([]);
  });

  it('parses comma-separated CORS origins', () => {
    const env = loadEnv({ ...valid, CORS_ALLOWED_ORIGINS: ' https://a.test , https://b.test ,' });
    expect(env.CORS_ALLOWED_ORIGINS).toEqual(['https://a.test', 'https://b.test']);
  });

  it('fails fast when required variables are missing', () => {
    expect(() => loadEnv({})).toThrow(EnvValidationError);
  });

  it('rejects a non-Postgres DATABASE_URL', () => {
    expect(() => loadEnv({ ...valid, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('never echoes secret values in validation errors', () => {
    const secret = 'postgresql-but-not-a-url-s3cr3t-p4ss';
    try {
      loadEnv({ ...valid, DATABASE_URL: secret });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as Error).message).not.toContain(secret);
    }
  });

  it('requires secrets of at least 32 characters and defaults the access-token lifetime', () => {
    expect(() => loadEnv({ ...valid, ACCESS_TOKEN_SECRET: 'short' })).toThrow(
      /ACCESS_TOKEN_SECRET/,
    );
    expect(() => loadEnv({ ...valid, IDENTIFIER_HASH_SECRET: undefined })).toThrow(
      /IDENTIFIER_HASH_SECRET/,
    );
    expect(loadEnv(valid).ACCESS_TOKEN_TTL_SECONDS).toBe(900);
  });

  it('rejects placeholder secrets in production only', () => {
    const placeholder = 'change_me_local_only_access_token_secret_0000';
    expect(loadEnv({ ...valid, ACCESS_TOKEN_SECRET: placeholder }).ACCESS_TOKEN_SECRET).toBe(
      placeholder,
    );
    expect(() =>
      loadEnv({ ...valid, NODE_ENV: 'production', ACCESS_TOKEN_SECRET: placeholder }),
    ).toThrow(/ACCESS_TOKEN_SECRET: looks like a development placeholder/);
  });

  it('forces API docs and pretty logs off in production', () => {
    const env = loadEnv({
      ...valid,
      NODE_ENV: 'production',
      API_DOCS_ENABLED: 'true',
      LOG_PRETTY: 'true',
    });
    expect(env.API_DOCS_ENABLED).toBe(false);
    expect(env.LOG_PRETTY).toBe(false);
  });
});
