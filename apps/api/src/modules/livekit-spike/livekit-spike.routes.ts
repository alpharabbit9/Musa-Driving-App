import express, { Router, type RequestHandler } from 'express';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  createSpikeToken,
  LiveKitWebhookVerifier,
  summariseWebhook,
  WebhookInbox,
  WebhookRejectedError,
  type LiveKitConfig,
  type SpikeRole,
} from '../../infrastructure/livekit/livekit.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import {
  clientIp,
  rateLimit,
  type RateLimiter,
} from '../../infrastructure/rate-limit/rate-limiter.js';
import { hasRole, requireAuth, requireRole } from '../../middleware/authorize.js';
import { sendData } from '../../shared/http/response.js';
import { UnauthenticatedError, ValidationError } from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import {
  SecurityEventType,
  type SecurityEventWriter,
} from '../../shared/security/security-events.js';

/**
 * Phase 9 feasibility spike (plan.md). Throwaway: Phase 10 replaces the token route with a join
 * that runs the Phase 6 eligibility checks, and Phase 11 replaces the in-memory webhook inbox
 * with PostgreSQL receipts and attendance intervals.
 *
 * Mounted only when LIVEKIT_SPIKE_ENABLED is on and this is not production.
 *
 *   POST /api/v1/dev/livekit/token      signed-in, active user → short-lived token + server URL
 *   GET  /api/v1/dev/livekit/webhooks   admin: the last verified webhook events
 *   POST /api/v1/webhooks/livekit       LiveKit → API, signature verified (no user auth)
 */

/** One fixed room: the spike never lets the client choose or invent a room name. */
export const SPIKE_ROOM = 'musa-spike';
const SPIKE_TOKEN_TTL_SECONDS = 10 * 60;
/** LiveKit retries failed webhooks for a while; accept events up to this old. */
const WEBHOOK_MAX_AGE_SECONDS = 5 * 60;

export interface LiveKitSpikeDeps {
  config: LiveKitConfig;
  db: Database;
  logger: AppLogger;
  limiter: RateLimiter;
  securityEvents: SecurityEventWriter;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
  now?: () => Date;
}

export interface LiveKitSpike {
  /** Mount at /api/v1/dev/livekit. */
  devRouter: Router;
  /** Mount at /api/v1/webhooks/livekit. */
  webhookRouter: Router;
  inbox: WebhookInbox;
}

export function createLiveKitSpike(deps: LiveKitSpikeDeps): LiveKitSpike {
  const now = deps.now ?? (() => new Date());
  const inbox = new WebhookInbox();
  const verifier = new LiveKitWebhookVerifier(deps.config, {
    maxAgeSeconds: WEBHOOK_MAX_AGE_SECONDS,
    now,
  });

  const devRouter = Router();
  devRouter.use(
    ...deps.protect,
    rateLimit(deps.limiter, 'general_authenticated', (req) => ({ user: requireAuth(req).userId })),
  );

  devRouter.post('/token', async (req, res) => {
    const auth = requireAuth(req);
    // The role comes from the account, never from the request (REALTIME_ARCHITECTURE §4).
    const role: SpikeRole =
      hasRole(auth, 'INSTRUCTOR') || hasRole(auth, 'ADMIN') ? 'host' : 'student';
    const token = await createSpikeToken(deps.config, {
      identity: `user:${auth.userId}`,
      room: SPIKE_ROOM,
      role,
      ttlSeconds: SPIKE_TOKEN_TTL_SECONDS,
    });
    sendData(res, {
      url: deps.config.url,
      token,
      room: SPIKE_ROOM,
      identity: `user:${auth.userId}`,
      role,
      expiresInSeconds: SPIKE_TOKEN_TTL_SECONDS,
    });
  });

  devRouter.get('/webhooks', requireRole('ADMIN'), (_req, res) => {
    sendData(res, inbox.list());
  });

  const webhookRouter = Router();
  // LiveKit posts `application/webhook+json`. The signature covers the exact bytes, so keep the
  // body raw: parsing and re-serialising would change it.
  webhookRouter.post('/', express.raw({ type: () => true, limit: '64kb' }), async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (raw.length === 0) {
      throw new ValidationError(null, 'The webhook body is empty.');
    }
    try {
      const event = await verifier.verify(raw, req.header('authorization'));
      const fresh = inbox.record(summariseWebhook(event, now()));
      deps.logger.info(
        { livekitEvent: event.event, room: event.room?.name, duplicate: !fresh },
        'LiveKit webhook received',
      );
      // 200 either way: a duplicate must not make LiveKit retry.
      res.status(200).json({ ok: true, duplicate: !fresh });
    } catch (err) {
      if (!(err instanceof WebhookRejectedError)) throw err;
      deps.logger.warn({ reason: err.reason }, 'LiveKit webhook rejected');
      if (err.reason === 'bad_signature') {
        await deps.securityEvents
          .record(deps.db, {
            type: SecurityEventType.WEBHOOK_SIGNATURE_INVALID,
            severity: 'WARNING',
            ip: clientIp(req),
            requestId: res.locals.requestId as string,
            metadata: { provider: 'livekit' },
          })
          .catch((writeErr: unknown) => {
            deps.logger.error({ err: writeErr }, 'Could not record the webhook security event');
          });
      }
      throw new UnauthenticatedError('The webhook could not be verified.', ErrorCode.TOKEN_INVALID);
    }
  });

  return { devRouter, webhookRouter, inbox };
}
