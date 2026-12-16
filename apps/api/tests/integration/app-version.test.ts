import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/infrastructure/database/prisma.js';
import { buildApi } from '../helpers/api.js';
import { connectTestDb } from '../helpers/db.js';

/** The app's version check: public, and answered before anyone signs in. */

let db: Database;

beforeAll(() => {
  db = connectTestDb();
});

afterAll(async () => {
  await db.$disconnect();
});

describe('GET /app/versions', () => {
  it('allows every build when nothing is set', async () => {
    const res = await request(buildApi(db).app).get('/api/v1/app/versions');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      android: { minBuild: 1, updateUrl: null },
      ios: { minBuild: 1, updateUrl: null },
    });
  });

  it('gives each platform its own oldest build and store page', async () => {
    const { app } = buildApi(db, {
      env: {
        ANDROID_MIN_BUILD: 7,
        ANDROID_UPDATE_URL: 'https://play.google.com/store/apps/details?id=test',
        IOS_MIN_BUILD: 3,
      },
    });

    const res = await request(app).get('/api/v1/app/versions');

    expect(res.body.data).toEqual({
      android: {
        minBuild: 7,
        updateUrl: 'https://play.google.com/store/apps/details?id=test',
      },
      ios: { minBuild: 3, updateUrl: null },
    });
  });
});
