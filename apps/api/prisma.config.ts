import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// The Prisma CLI does not read .env files by itself. Load it when present (local dev only);
// CI and deployed environments provide real environment variables.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // Sample data for local development only; the script refuses production and remote hosts.
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Migrations need a direct (non-pooled) connection. On Neon, DIRECT_URL is the direct host
    // and DATABASE_URL is the pooled host used by the running app. Locally both are the same.
    url: process.env['DIRECT_URL'] ?? process.env['DATABASE_URL'] ?? '',
  },
});
