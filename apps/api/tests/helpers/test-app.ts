import { pino } from 'pino';
import { createApp, type AppDependencies } from '../../src/app.js';
import type { ReadinessCheck } from '../../src/infrastructure/health/readiness.js';

export const silentLogger = pino({ level: 'silent' });

/** Builds the app with safe test defaults; override any dependency per test. */
export function buildTestApp(
  overrides: Partial<Omit<AppDependencies, 'env'>> & { env?: Partial<AppDependencies['env']> } = {},
) {
  const readinessChecks: ReadinessCheck[] = overrides.readinessChecks ?? [
    { name: 'fake', check: async () => {} },
  ];
  return createApp({
    logger: overrides.logger ?? silentLogger,
    readinessChecks,
    ...(overrides.services ? { services: overrides.services } : {}),
    env: {
      NODE_ENV: 'test',
      CORS_ALLOWED_ORIGINS: ['https://app.example.test'],
      TRUST_PROXY_HOPS: 0,
      BODY_LIMIT: '1kb',
      API_DOCS_ENABLED: true,
      ...overrides.env,
    },
  });
}
