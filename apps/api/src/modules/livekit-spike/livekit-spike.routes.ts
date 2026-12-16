import { Router, type RequestHandler } from 'express';
import type { Database } from '../../infrastructure/database/prisma.js';
import {
  createSpikeToken,
  identityForUser,
  type LiveKitConfig,
  type SpikeRole,
} from '../../infrastructure/livekit/livekit.js';
import { rateLimit, type RateLimiter } from '../../infrastructure/rate-limit/rate-limiter.js';
import { hasRole, requireAuth, requireRole } from '../../middleware/authorize.js';
import { sendData } from '../../shared/http/response.js';

/**
 * Phase 9 feasibility spike (plan.md). Throwaway: Phase 10 replaces the token route with a join
 * that runs the Phase 6 eligibility checks.
 *
 * Mounted only when LIVEKIT_SPIKE_ENABLED is on and this is not production.
 *
 *   POST /api/v1/dev/livekit/token      signed-in, active user → short-lived token + server URL
 *   GET  /api/v1/dev/livekit/webhooks   admin: the last webhook receipts, from PostgreSQL
 *
 * The webhook receiver itself is no longer part of the spike: since Phase 11 it is the real
 * attendance receiver (modules/attendance/attendance-webhook.routes.ts), mounted whenever
 * LiveKit is configured.
 */

/** One fixed room: the spike never lets the client choose or invent a room name. */
export const SPIKE_ROOM = 'musa-spike';
const SPIKE_TOKEN_TTL_SECONDS = 10 * 60;
const RECEIPTS_SHOWN = 200;

export interface LiveKitSpikeDeps {
  config: LiveKitConfig;
  db: Database;
  limiter: RateLimiter;
  /** `protect(...)`: signed in, ACTIVE account, full session. */
  protect: RequestHandler[];
}

export interface LiveKitSpike {
  /** Mount at /api/v1/dev/livekit. */
  devRouter: Router;
}

export function createLiveKitSpike(deps: LiveKitSpikeDeps): LiveKitSpike {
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
      identity: identityForUser(auth.userId),
      room: SPIKE_ROOM,
      role,
      ttlSeconds: SPIKE_TOKEN_TTL_SECONDS,
    });
    sendData(res, {
      url: deps.config.url,
      token,
      room: SPIKE_ROOM,
      identity: identityForUser(auth.userId),
      role,
      expiresInSeconds: SPIKE_TOKEN_TTL_SECONDS,
    });
  });

  // What LiveKit has sent, as stored: event type, outcome and the participant identity (an
  // account id, never a name).
  devRouter.get('/webhooks', requireRole('ADMIN'), async (_req, res) => {
    const receipts = await deps.db.attendanceEvent.findMany({
      orderBy: { receivedAt: 'desc' },
      take: RECEIPTS_SHOWN,
      select: {
        providerEventId: true,
        eventType: true,
        status: true,
        errorCode: true,
        meetingId: true,
        participantIdentity: true,
        occurredAt: true,
        receivedAt: true,
      },
    });
    sendData(
      res,
      receipts.map((receipt) => ({
        id: receipt.providerEventId,
        event: receipt.eventType,
        status: receipt.status,
        reason: receipt.errorCode,
        meetingId: receipt.meetingId,
        participant: receipt.participantIdentity,
        occurredAt: receipt.occurredAt.toISOString(),
        receivedAt: receipt.receivedAt.toISOString(),
      })),
    );
  });

  return { devRouter };
}
