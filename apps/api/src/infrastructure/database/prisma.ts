import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import type { ReadinessCheck } from '../health/readiness.js';

export type Database = PrismaClient;

/**
 * Creates the Prisma client using the node-postgres driver adapter.
 * `DATABASE_URL` is the runtime connection (Neon: the pooled host).
 */
export function createDatabase(databaseUrl: string): Database {
  const adapter = new PrismaPg({
    connectionString: databaseUrl,
    // Keep the pool small: Neon's pooler multiplexes connections, and the free tier is
    // sized for low concurrency. Tune from real metrics in Phase 8.
    max: 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  return new PrismaClient({ adapter });
}

export function databaseReadinessCheck(db: Database): ReadinessCheck {
  return {
    name: 'database',
    check: async () => {
      await db.$queryRaw`SELECT 1`;
    },
  };
}
