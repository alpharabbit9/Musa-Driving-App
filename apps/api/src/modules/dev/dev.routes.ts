import { Router } from 'express';
import type { DevMailboxSmsProvider } from '../../infrastructure/sms/sms-provider.js';
import { sendData } from '../../shared/http/response.js';

/**
 * Development-only helpers, mounted at /api/v1/dev only when SMS_PROVIDER is `dev_mailbox`,
 * which the environment check refuses in production (plan.md A7).
 *
 * GET /dev/sms lists the most recent text messages, newest first, so a developer can read a
 * sign-in code while testing the app on an emulator.
 */
export function devRouter(deps: { mailbox: DevMailboxSmsProvider }): Router {
  const router = Router();
  router.get('/sms', (_req, res) => {
    sendData(res, deps.mailbox.list());
  });
  return router;
}
