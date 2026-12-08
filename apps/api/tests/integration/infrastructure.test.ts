import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import {
  createRedis,
  redisReadinessCheck,
  type RedisClient,
} from '../../src/infrastructure/cache/redis.js';
import {
  createDatabase,
  databaseReadinessCheck,
  type Database,
} from '../../src/infrastructure/database/prisma.js';
import { buildTestApp } from '../helpers/test-app.js';

/**
 * Runs against the real Postgres and Redis from docker-compose (or CI services).
 * Start them with `pnpm db:up` first.
 */
describe('infrastructure (real Postgres + Redis)', () => {
  let db: Database;
  let redis: RedisClient;

  beforeAll(async () => {
    const env = loadEnv();
    db = createDatabase(env.DATABASE_URL);
    redis = createRedis(env.REDIS_URL);
    await redis.connect();
  });

  afterAll(async () => {
    await redis.quit();
    await db.$disconnect();
  });

  it('connects to PostgreSQL through Prisma', async () => {
    const rows = await db.$queryRaw<{ ok: number }[]>`SELECT 1::int AS ok`;
    expect(rows).toEqual([{ ok: 1 }]);
  });

  it('stores timestamps in UTC', async () => {
    const rows = await db.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`;
    expect(rows[0]?.tz).toBe('UTC');
  });

  it('reports ready when the database and Redis are reachable', async () => {
    const app = buildTestApp({
      readinessChecks: [databaseReadinessCheck(db), redisReadinessCheck(redis)],
    });
    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'ready' });
  });
});
