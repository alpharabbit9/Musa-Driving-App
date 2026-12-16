import { describe, expect, it } from 'vitest';
import { EnvValidationError, loadEnv } from '../../src/config/env.js';

const valid = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  ACCESS_TOKEN_SECRET: 'a'.repeat(32),
  IDENTIFIER_HASH_SECRET: 'b'.repeat(32),
  REFRESH_TOKEN_HASH_SECRET: 'c'.repeat(32),
  OTP_HASH_SECRET: 'd'.repeat(32),
  JOIN_CODE_HASH_SECRET: 'e'.repeat(32),
};

const prod = { ...valid, NODE_ENV: 'production', DEPLOY_ENV: 'production' };
const twilio = {
  TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`,
  TWILIO_AUTH_TOKEN: 'f'.repeat(32),
  TWILIO_MESSAGING_SERVICE_SID: `MG${'1'.repeat(32)}`,
};
const s3 = {
  S3_ENDPOINT: 'https://example-account.r2.cloudflarestorage.com',
  S3_ACCESS_KEY_ID: 'example-access-key-id',
  S3_SECRET_ACCESS_KEY: 'example-secret-access-key-value',
  S3_FILES_BUCKET: 'musa-staging-files',
  S3_BACKUPS_BUCKET: 'musa-staging-backups',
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

  it('treats blank optional values as not set (server .env template lines like SENTRY_DSN=)', () => {
    const env = loadEnv({
      ...prod,
      ...twilio,
      TWILIO_MESSAGING_SERVICE_SID: '',
      TWILIO_FROM: '+447700900123',
      SENTRY_DSN: '',
      NEON_API_KEY: '',
      NEON_PROJECT_ID: '',
      FCM_SERVICE_ACCOUNT_JSON: '',
      S3_ENDPOINT: ' ',
      S3_ACCESS_KEY_ID: '',
      S3_SECRET_ACCESS_KEY: '',
      CORS_ALLOWED_ORIGINS: '',
    });
    expect(env.SENTRY_DSN).toBeUndefined();
    expect(env.STORAGE_PROVIDER).toBe('none');
    expect(env.PUSH_PROVIDER).toBe('none');
    expect(env.SMS_PROVIDER).toBe('twilio');
    expect(env.CORS_ALLOWED_ORIGINS).toEqual([]);
  });

  it('still refuses a blank required value', () => {
    expect(() => loadEnv({ ...valid, OTP_HASH_SECRET: '' })).toThrow(/OTP_HASH_SECRET/);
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
      DEPLOY_ENV: 'staging',
      API_DOCS_ENABLED: 'true',
      LOG_PRETTY: 'true',
    });
    expect(env.API_DOCS_ENABLED).toBe(false);
    expect(env.LOG_PRETTY).toBe(false);
  });

  it('defaults the sign-in settings from ADR-006', () => {
    const env = loadEnv(valid);
    expect(env).toMatchObject({
      REFRESH_TOKEN_TTL_DAYS: 30,
      OTP_TTL_SECONDS: 300,
      OTP_MAX_ATTEMPTS: 5,
      OTP_RESEND_COOLDOWN_SECONDS: 60,
    });
    expect(() => loadEnv({ ...valid, OTP_HASH_SECRET: 'short' })).toThrow(/OTP_HASH_SECRET/);
    expect(() => loadEnv({ ...valid, REFRESH_TOKEN_HASH_SECRET: undefined })).toThrow(
      /REFRESH_TOKEN_HASH_SECRET/,
    );
  });

  it('uses the dev SMS mailbox and fictional numbers outside production only', () => {
    const dev = loadEnv(valid);
    expect(dev.SMS_PROVIDER).toBe('dev_mailbox');
    expect(dev.ALLOW_FICTIONAL_PHONES).toBe(true);

    const production = loadEnv({ ...valid, NODE_ENV: 'production', DEPLOY_ENV: 'production' });
    expect(production.SMS_PROVIDER).toBe('none');
    expect(production.ALLOW_FICTIONAL_PHONES).toBe(false);

    expect(() => loadEnv({ ...prod, SMS_PROVIDER: 'dev_mailbox' })).toThrow(
      /SMS_PROVIDER: dev_mailbox exposes sign-in codes/,
    );
  });

  it('needs DEPLOY_ENV staging or production when NODE_ENV is production', () => {
    expect(() => loadEnv({ ...valid, NODE_ENV: 'production' })).toThrow(/DEPLOY_ENV/);
    expect(loadEnv(prod).DEPLOY_ENV).toBe('production');
    expect(loadEnv(valid).DEPLOY_ENV).toBe('development');
  });

  it('uses Twilio in production when an account SID is set, and checks its settings', () => {
    expect(loadEnv({ ...prod, ...twilio }).SMS_PROVIDER).toBe('twilio');
    expect(() => loadEnv({ ...prod, ...twilio, TWILIO_MESSAGING_SERVICE_SID: undefined })).toThrow(
      /TWILIO_/,
    );
    expect(
      loadEnv({
        ...prod,
        ...twilio,
        TWILIO_MESSAGING_SERVICE_SID: undefined,
        TWILIO_FROM: 'MusaTheory',
      }).SMS_PROVIDER,
    ).toBe('twilio');
    expect(() => loadEnv({ ...prod, ...twilio, TWILIO_ACCOUNT_SID: 'AC123' })).toThrow(
      /TWILIO_ACCOUNT_SID/,
    );
    expect(() => loadEnv({ ...prod, SMS_PROVIDER: 'twilio' })).toThrow(/TWILIO_/);
  });

  it('turns storage on when an endpoint is set, and checks the bucket settings', () => {
    expect(loadEnv(valid).STORAGE_PROVIDER).toBe('none');
    const env = loadEnv({ ...valid, ...s3 });
    expect(env.STORAGE_PROVIDER).toBe('s3');
    expect(env.S3_REGION).toBe('auto');
    expect(() => loadEnv({ ...valid, ...s3, S3_SECRET_ACCESS_KEY: undefined })).toThrow(
      /S3_SECRET_ACCESS_KEY/,
    );
    expect(() =>
      loadEnv({ ...valid, ...s3, S3_FILES_BUCKET: undefined, S3_BACKUPS_BUCKET: undefined }),
    ).toThrow(/S3_FILES_BUCKET/);
  });

  it('only allows backups with a backups bucket, and bounds their retention', () => {
    expect(loadEnv({ ...valid, ...s3, BACKUP_ENABLED: 'true' })).toMatchObject({
      BACKUP_ENABLED: true,
      BACKUP_RETENTION_DAYS: 30,
    });
    expect(() => loadEnv({ ...valid, BACKUP_ENABLED: 'true' })).toThrow(/S3_BACKUPS_BUCKET/);
    expect(() => loadEnv({ ...valid, ...s3, BACKUP_RETENTION_DAYS: '3' })).toThrow(
      /BACKUP_RETENTION_DAYS/,
    );
  });

  it('needs a Neon project id with a Neon API key', () => {
    expect(() => loadEnv({ ...valid, NEON_API_KEY: 'n'.repeat(40) })).toThrow(/NEON_PROJECT_ID/);
    expect(
      loadEnv({ ...valid, NEON_API_KEY: 'n'.repeat(40), NEON_PROJECT_ID: 'example-project-123' }),
    ).toMatchObject({ NEON_COMPUTE_HOURS_LIMIT: 100, NEON_USAGE_ALERT_PERCENT: 70 });
  });
});

describe('WEB_BASE_URL (the join website, Phase 13)', () => {
  it('is optional, and keeps only the origin', () => {
    expect(loadEnv(valid).WEB_BASE_URL).toBeUndefined();
    expect(loadEnv({ ...valid, WEB_BASE_URL: 'https://join.example.org/' }).WEB_BASE_URL).toBe(
      'https://join.example.org',
    );
    expect(loadEnv({ ...valid, WEB_BASE_URL: 'http://localhost:3100' }).WEB_BASE_URL).toBe(
      'http://localhost:3100',
    );
  });

  it('refuses a path, and plain http in production', () => {
    expect(() => loadEnv({ ...valid, WEB_BASE_URL: 'https://example.org/join' })).toThrow(
      /WEB_BASE_URL: must be only the address/,
    );
    expect(() => loadEnv({ ...prod, WEB_BASE_URL: 'http://join.example.org' })).toThrow(
      /WEB_BASE_URL: must use https/,
    );
  });
});

describe('the oldest app builds allowed', () => {
  it('allows every build unless told otherwise', () => {
    const env = loadEnv({ ...valid, ANDROID_UPDATE_URL: '' });
    expect(env).toMatchObject({ ANDROID_MIN_BUILD: 1, IOS_MIN_BUILD: 1 });
    expect(env.ANDROID_UPDATE_URL).toBeUndefined();
  });

  it('refuses a version name instead of a build number, and a link that is not https', () => {
    expect(() => loadEnv({ ...valid, ANDROID_MIN_BUILD: '1.2.0' })).toThrow(/ANDROID_MIN_BUILD/);
    expect(() => loadEnv({ ...valid, IOS_MIN_BUILD: '0' })).toThrow(/IOS_MIN_BUILD/);
    expect(() => loadEnv({ ...valid, ANDROID_UPDATE_URL: 'http://example.org' })).toThrow(
      /ANDROID_UPDATE_URL/,
    );
  });
});
