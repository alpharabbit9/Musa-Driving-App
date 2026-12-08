import type { Prisma, SecurityEventSeverity } from '../../generated/prisma/client.js';
import type { DbClient } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import type { IdentifierHasher } from './identifier-hash.js';
import { toSafeJson } from './safe-json.js';

/**
 * Security events (DATABASE_DESIGN §2, SECURITY §8 "monitor unusual activity"): signals worth
 * reviewing, as opposed to audit_logs, which record deliberate admin actions.
 *
 * Write one only for rare, meaningful signals. High-volume noise (every malformed token from a
 * bot) belongs in logs, or it would wake Neon's free-tier database for nothing (plan.md §3.3).
 */
export const SecurityEventType = {
  /** A rotated refresh token was presented again; the session is revoked (ADR-006). */
  REFRESH_TOKEN_REUSE: 'refresh_token.reuse',
  /** A valid access token named a session that belongs to another user. */
  SESSION_TOKEN_MISMATCH: 'session.token_mismatch',
  /** An OTP challenge was invalidated after too many wrong codes. */
  OTP_TOO_MANY_ATTEMPTS: 'otp.too_many_attempts',
  /** Repeated wrong join codes for one meeting (ADR-007). */
  JOIN_CODE_REPEATED_FAILURES: 'join_code.repeated_failures',
  /** A LiveKit webhook failed signature verification (Phase 11). */
  WEBHOOK_SIGNATURE_INVALID: 'webhook.signature_invalid',
} as const;

export type SecurityEventType = (typeof SecurityEventType)[keyof typeof SecurityEventType];

export interface SecurityEventInput {
  type: SecurityEventType;
  severity: SecurityEventSeverity;
  userId?: string;
  sessionId?: string;
  /** Raw client IP; only its keyed hash is stored. */
  ip?: string;
  requestId?: string;
  /** Non-sensitive context. Secret-bearing keys are redacted automatically. */
  metadata?: object;
}

export class SecurityEventWriter {
  constructor(
    private readonly hasher: IdentifierHasher,
    private readonly logger: AppLogger,
  ) {}

  /** Pass a transaction client to record the event atomically with a related change. */
  async record(client: DbClient, event: SecurityEventInput): Promise<void> {
    this.logger.warn(
      {
        securityEvent: event.type,
        severity: event.severity,
        userId: event.userId,
        sessionId: event.sessionId,
        requestId: event.requestId,
      },
      'Security event',
    );
    await client.securityEvent.create({
      data: {
        type: event.type,
        severity: event.severity,
        userId: event.userId ?? null,
        sessionId: event.sessionId ?? null,
        ipHash: event.ip ? this.hasher.hash('ip', event.ip) : null,
        requestId: event.requestId ?? null,
        metadata:
          event.metadata === undefined
            ? undefined
            : (toSafeJson(event.metadata) as Prisma.InputJsonValue),
      },
    });
  }
}
