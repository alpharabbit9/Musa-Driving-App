import { Router } from 'express';
import type { Env } from '../../config/env.js';
import { sendData } from '../../shared/http/response.js';
import type { AppVersions } from './app-version.schemas.js';

type AppVersionEnv = Partial<
  Pick<Env, 'ANDROID_MIN_BUILD' | 'ANDROID_UPDATE_URL' | 'IOS_MIN_BUILD' | 'IOS_UPDATE_URL'>
>;

export function appVersionsFrom(env: AppVersionEnv): AppVersions {
  return {
    android: { minBuild: env.ANDROID_MIN_BUILD ?? 1, updateUrl: env.ANDROID_UPDATE_URL ?? null },
    ios: { minBuild: env.IOS_MIN_BUILD ?? 1, updateUrl: env.IOS_UPDATE_URL ?? null },
  };
}

/**
 * GET /app/versions: the oldest app build that may still be used, per platform. The app asks at
 * every launch, before anyone signs in. Like /health it only reads settings (no database, no
 * Redis), so it needs no rate limit.
 *
 * Released apps depend on this answer: never move it or change the meaning of its fields.
 */
export function appVersionRouter(versions: AppVersions): Router {
  const router = Router();
  router.get('/versions', (_req, res) => {
    sendData(res, versions);
  });
  return router;
}
