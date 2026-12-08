import { defineConfig } from 'vitest/config';

/**
 * Two projects:
 * - unit: fast, no external services. Runs everywhere (`pnpm test`).
 * - integration: talks to real Postgres and Redis from docker-compose (`pnpm test:integration`).
 *   Settings come from .env.test; CI provides the same services.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          // Resets the test database and applies every migration from empty, once per run.
          globalSetup: ['tests/integration/global-setup.ts'],
          setupFiles: ['tests/integration/setup.ts'],
          testTimeout: 20_000,
          hookTimeout: 30_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
