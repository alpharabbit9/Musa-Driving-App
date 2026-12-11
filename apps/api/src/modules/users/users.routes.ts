import { Router, type RequestHandler } from 'express';
import { rateLimit, type RateLimiter } from '../../infrastructure/rate-limit/rate-limiter.js';
import { requireAuth, requireRole } from '../../middleware/authorize.js';
import { parseRequest } from '../../middleware/validate.js';
import { sendData } from '../../shared/http/response.js';
import { profileUpdateBody } from '../auth/auth.schemas.js';
import type { CoursesService } from '../courses/courses.service.js';
import {
  photoConfirmBody,
  photoUploadBody,
  type ProfilePhotoService,
} from './profile-photo.service.js';
import type { UsersService } from './users.service.js';

export interface UsersRouterDeps {
  users: UsersService;
  /** For `GET /users/me/groups` (plan.md Phase 5). */
  courses: CoursesService;
  photos: ProfilePhotoService;
  limiter: RateLimiter;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

/** Mounted at /api/v1/users. Deny by default: every route needs an active account. */
export function usersRouter(deps: UsersRouterDeps): Router {
  const router = Router();
  router.use(
    ...deps.protect,
    rateLimit(deps.limiter, 'general_authenticated', (req) => ({ user: requireAuth(req).userId })),
  );

  router.get('/me', async (req, res) => {
    sendData(res, await deps.users.getProfile(requireAuth(req).userId));
  });

  router.patch('/me', async (req, res) => {
    const body = parseRequest(req, 'body', profileUpdateBody);
    sendData(
      res,
      await deps.users.updateProfile(
        requireAuth(req).userId,
        { name: body.name },
        res.locals['requestId'] as string,
      ),
    );
  });

  // Profile photo (plan.md Phase 8): signed upload, then confirm. See ProfilePhotoService.
  const uploadLimit = rateLimit(deps.limiter, 'file_upload', (req) => ({
    user: requireAuth(req).userId,
  }));

  router.post('/me/photo/upload-url', uploadLimit, async (req, res) => {
    const body = parseRequest(req, 'body', photoUploadBody);
    sendData(res, await deps.photos.startUpload(requireAuth(req).userId, body), { status: 201 });
  });

  router.put('/me/photo', async (req, res) => {
    const body = parseRequest(req, 'body', photoConfirmBody);
    const userId = requireAuth(req).userId;
    await deps.photos.confirm(userId, body.fileId, res.locals['requestId'] as string);
    sendData(res, await deps.users.getProfile(userId));
  });

  router.delete('/me/photo', async (req, res) => {
    const userId = requireAuth(req).userId;
    await deps.photos.remove(userId, res.locals['requestId'] as string);
    sendData(res, await deps.users.getProfile(userId));
  });

  /** The student's enrolled groups: active groups in active courses (plan.md Phase 5). */
  router.get('/me/groups', requireRole('STUDENT'), async (req, res) => {
    sendData(res, await deps.courses.myGroups(requireAuth(req)));
  });

  return router;
}
