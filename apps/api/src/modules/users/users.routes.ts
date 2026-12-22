import { Router, type RequestHandler } from 'express';
import { rateLimit, type RateLimiter } from '../../infrastructure/rate-limit/rate-limiter.js';
import { requireAuth, requireRole, requireSignedIn } from '../../middleware/authorize.js';
import { parseRequest } from '../../middleware/validate.js';
import { sendData } from '../../shared/http/response.js';
import { profileUpdateBody } from '../auth/auth.schemas.js';
import type { GroupsService } from '../groups/groups.service.js';
import {
  photoConfirmBody,
  photoUploadBody,
  type ProfilePhotoService,
} from './profile-photo.service.js';
import type { UsersService } from './users.service.js';

export interface UsersRouterDeps {
  users: UsersService;
  /** For `GET /users/me/groups` (plan.md Phase 5). */
  groups: GroupsService;
  photos: ProfilePhotoService;
  limiter: RateLimiter;
  /** `authenticate(...)` alone: any live session. */
  authenticate: RequestHandler;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

/**
 * Mounted at /api/v1/users. Deny by default: every route needs an active account, except the
 * three profile photo routes, which an applicant waiting for approval may also use, so they
 * can add their own photo while signing up and the school sees it when reviewing them.
 */
export function usersRouter(deps: UsersRouterDeps): Router {
  const router = Router();
  const perUser = rateLimit(deps.limiter, 'general_authenticated', (req) => ({
    user: requireAuth(req).userId,
  }));

  // Profile photo (plan.md Phase 8): signed upload, then confirm. See ProfilePhotoService.
  // Before `protect`, so these answer an ACTIVE or PENDING_APPROVAL account with any session.
  const ownPhoto = [deps.authenticate, requireSignedIn(), perUser];
  const uploadLimit = rateLimit(deps.limiter, 'file_upload', (req) => ({
    user: requireAuth(req).userId,
  }));

  router.post('/me/photo/upload-url', ...ownPhoto, uploadLimit, async (req, res) => {
    const body = parseRequest(req, 'body', photoUploadBody);
    sendData(res, await deps.photos.startUpload(requireAuth(req).userId, body), { status: 201 });
  });

  router.put('/me/photo', ...ownPhoto, async (req, res) => {
    const body = parseRequest(req, 'body', photoConfirmBody);
    const userId = requireAuth(req).userId;
    await deps.photos.confirm(userId, body.fileId, res.locals['requestId'] as string);
    sendData(res, await deps.users.getProfile(userId));
  });

  router.delete('/me/photo', ...ownPhoto, async (req, res) => {
    const userId = requireAuth(req).userId;
    await deps.photos.remove(userId, res.locals['requestId'] as string);
    sendData(res, await deps.users.getProfile(userId));
  });

  router.use(...deps.protect, perUser);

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

  /** The student's enrolled groups: active groups only (plan.md Phase 5). */
  router.get('/me/groups', requireRole('STUDENT'), async (req, res) => {
    sendData(res, await deps.groups.myGroups(requireAuth(req)));
  });

  return router;
}
