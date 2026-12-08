import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

/**
 * Runs once before the integration suite: drops the test database's schema and applies every
 * migration from scratch. This proves on every run (locally and in CI) that the migrations
 * apply cleanly to an empty database (plan.md Phase 2 exit).
 */
export default async function setup(): Promise<void> {
  const apiRoot = resolve(import.meta.dirname, '../..');
  const envFile = resolve(apiRoot, '.env.test');
  if (!process.env['CI'] && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }

  const url = process.env['DIRECT_URL'] ?? process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is not set for integration tests');
  const databaseName = new URL(url).pathname.replace(/^\//, '');
  if (!databaseName.includes('test')) {
    // Never wipe a development or deployed database by accident.
    throw new Error(
      `Refusing to reset "${databaseName}": the test database name must contain "test"`,
    );
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }

  execSync('pnpm exec prisma migrate deploy', {
    cwd: apiRoot,
    env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
