import express, { Router } from 'express';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  LiveKitWebhookVerifier,
  SESSION_ATTRIBUTE,
  WebhookRejectedError,
  type LiveKitConfig,
} from '../../infrastructure/livekit/livekit.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { clientIp } from '../../infrastructure/rate-limit/rate-limiter.js';
import { UnauthenticatedError, ValidationError } from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import {
  SecurityEventType,
  type SecurityEventWriter,
} from '../../shared/security/security-events.js';
import { userIdFromIdentity } from '../../infrastructure/livekit/livekit.js';
import type { RoomGuard } from '../meetings/room-guard.js';
import type { AttendanceEvents } from './attendance-events.js';

/**
 * POST /api/v1/webhooks/livekit: LiveKit → API (REALTIME_ARCHITECTURE §6, ATTENDANCE_SYSTEM §4).
 * No user sign-in: the request is trusted only if its signature checks out against the raw body.
 *
 * - Bad or missing signature, or a stale event → 401, and a bad signature is recorded as a
 *   security event (without the body).
 * - A verified event → 200, also for a repeat (so LiveKit stops retrying) and for an event that
 *   isn't about one of our classes (recorded as IGNORED).
 * - A database failure → 500, so LiveKit retries; the event id makes the retry safe.
 *
 * Mounted whenever LiveKit is configured, in every environment.
 */

/** LiveKit retries failed webhooks for a while; accept events up to this old. */
const WEBHOOK_MAX_AGE_SECONDS = 5 * 60;

export interface LiveKitWebhookDeps {
  config: LiveKitConfig;
  db: Database;
  logger: AppLogger;
  securityEvents: SecurityEventWriter;
  attendance: AttendanceEvents;
  /** Disconnects someone who joined with a ticket they may no longer use. */
  guard?: Pick<RoomGuard, 'joined'>;
  now?: () => Date;
}

export function liveKitWebhookRouter(deps: LiveKitWebhookDeps): Router {
  const verifier = new LiveKitWebhookVerifier(deps.config, {
    maxAgeSeconds: WEBHOOK_MAX_AGE_SECONDS,
    now: deps.now ?? (() => new Date()),
  });

  const router = Router();
  // LiveKit posts `application/webhook+json`. The signature covers the exact bytes, so keep the
  // body raw: parsing and re-serialising would change it.
  router.post('/', express.raw({ type: () => true, limit: '64kb' }), async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (raw.length === 0) {
      throw new ValidationError(null, 'The webhook body is empty.');
    }

    let event;
    try {
      event = await verifier.verify(raw, req.header('authorization'));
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

    const recorded = await deps.attendance.record(event);
    // Also for a repeat: if LiveKit couldn't be told last time, this is the second chance.
    const userId = userIdFromIdentity(event.participant?.identity ?? null);
    const denied =
      event.event === 'participant_joined' && userId && event.room?.name
        ? await deps.guard?.joined(
            event.room.name,
            userId,
            event.participant?.attributes[SESSION_ATTRIBUTE],
          )
        : null;
    deps.logger.info(
      {
        livekitEvent: event.event,
        room: event.room?.name,
        duplicate: recorded.duplicate,
        status: recorded.status,
        reason: recorded.reason,
        ...(denied ? { denied } : {}),
      },
      'LiveKit webhook received',
    );
    res.status(200).json({ ok: true, duplicate: recorded.duplicate });
  });
  return router;
}
