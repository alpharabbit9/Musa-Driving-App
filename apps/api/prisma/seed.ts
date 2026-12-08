/**
 * Development seed: `pnpm db:seed` (runs `prisma db seed`).
 *
 * Roles are created by the first migration, so production needs no seed. This script only
 * adds SAMPLE data and refuses to run in production or against a non-local database.
 */
import { createDatabase } from '../src/infrastructure/database/prisma.js';
import { seedDevData } from './seed/dev-data.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

async function main(): Promise<number> {
  const nodeEnv = process.env['NODE_ENV'] ?? 'development';
  const databaseUrl = process.env['DATABASE_URL'];

  if (nodeEnv === 'production') {
    console.error('Refusing to seed sample data with NODE_ENV=production.');
    return 1;
  }
  if (!databaseUrl) {
    console.error('DATABASE_URL is not set.');
    return 1;
  }
  const host = new URL(databaseUrl).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    console.error(`Refusing to seed sample data into a non-local database (${host}).`);
    return 1;
  }

  const db = createDatabase(databaseUrl);
  try {
    const summary = await seedDevData(db);
    console.log(
      `Seeded ${summary.users} users, ${summary.courses} courses, ${summary.groups} groups, ` +
        `${summary.enrollments} enrollments and ${summary.assignments} instructor assignments.`,
    );
    return 0;
  } finally {
    await db.$disconnect();
  }
}

process.exitCode = await main();
