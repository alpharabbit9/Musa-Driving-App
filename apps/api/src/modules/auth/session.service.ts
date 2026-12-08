import type {
  AccountStatus,
  DevicePlatform,
  SessionRevocationReason,
} from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import { isUniqueViolation, withTransaction } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import type { OutboxWriter } from '../../infrastructure/outbox/outbox.js';
import { OutboxEventType } from '../../infrastructure/outbox/outbox.js';
import type { RateLimiter } from '../../infrastructure/rate-limit/rate-limiter.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../../shared/audit/audit-log.js';
import type { AccessTokenService } from '../../shared/auth/access-token.js';
import type { RefreshTokenHasher } from '../../shared/auth/refresh-token.js';
import {
  AccountNotActiveError,
  ConflictError,
  UnauthenticatedError,
  type BlockedAccountStatus,
} from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import {
  SecurityEventType,
  type SecurityEventWriter,
} from '../../shared/security/security-events.js';
import { sortRoles, type MeView } from './me.js';
import { revokeSession } from './session-revocation.js';

/**
 * Sessions (ADR-002, ADR-006).
 *
 * - One active session per user, enforced by the partial unique index
 *   `sessions_one_active_per_user_uq`. A second sign-in while a FULL session is active gets
 *   409 ACTIVE_SESSION_EXISTS; it never replaces the first (lost devices: admin only, D4).
 * - STATUS_ONLY sessions (accounts waiting for approval) grant no platform access, so a newer
 *   sign-in replaces them instead of being blocked.
 * - Refresh tokens rotate on every use. Presenting the previous token again is reuse: the
 *   session is revoked and a security event recorded.
 */

export interface SessionSettings {
  /** Refresh-token lifetime from sign-in. Rotation does not extend it. */
  refreshTokenTtlDays: number;
}

export interface DeviceInput {
  platform: DevicePlatform;
  model?: string | undefined;
  osVersion?: string | undefined;
  appVersion?: string | undefined;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

export interface SignInResult {
  /** True when this sign-in created the account (a new registration). */
  newAccount: boolean;
  tokens: IssuedTokens;
  me: MeView;
}

export interface SessionServiceDeps {
  db: Database;
  logger: AppLogger;
  accessTokens: Pick<AccessTokenService, 'sign'>;
  refreshTokens: RefreshTokenHasher;
  outbox: Pick<OutboxWriter, 'write'>;
  securityEvents: Pick<SecurityEventWriter, 'record'>;
  limiter: Pick<RateLimiter, 'enforce'>;
  settings: SessionSettings;
  now?: () => Date;
}

const ACTIVE_SESSION_INDEX = 'sessions_one_active_per_user_uq';
const PHONE_INDEX = 'users_phone_e164_uq';
const DAY_MS = 24 * 60 * 60 * 1000;

const userSelect = {
  id: true,
  name: true,
  phoneE164: true,
  status: true,
  statusReason: true,
  phoneVerifiedAt: true,
  createdAt: true,
  roles: { select: { role: { select: { name: true } } } },
} as const;

export class SessionService {
  private readonly now: () => Date;

  constructor(private readonly deps: SessionServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Called after a code was verified for `phoneE164`. Registers a new number, opens a
   * status-only session for a waiting applicant, opens a full session for an active account,
   * and refuses everyone else with their account-status code (AUTHENTICATION §4).
   */
  async signIn(input: { phoneE164: string; device: DeviceInput }): Promise<SignInResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.signInOnce(input);
      } catch (err) {
        if (isUniqueViolation(err, ACTIVE_SESSION_INDEX)) {
          // Another sign-in for the same account committed first (concurrent logins).
          throw activeSessionExists();
        }
        if (attempt === 0 && isUniqueViolation(err, PHONE_INDEX)) {
          // Two first-time sign-ins for one number raced; the account now exists, so retry.
          continue;
        }
        throw err;
      }
    }
  }

  private async signInOnce(input: {
    phoneE164: string;
    device: DeviceInput;
  }): Promise<SignInResult> {
    const now = this.now();
    const refresh = this.deps.refreshTokens.generate();
    const refreshTokenExpiresAt = new Date(
      now.getTime() + this.deps.settings.refreshTokenTtlDays * DAY_MS,
    );

    const result = await withTransaction(this.deps, async (tx, ctx) => {
      let user = await tx.user.findUnique({
        where: { phoneE164: input.phoneE164 },
        select: userSelect,
      });
      let newAccount = false;

      if (!user) {
        // OTP proves the person can receive texts at this number, nothing more: the account
        // waits for an admin (AUTHENTICATION §1).
        const studentRole = await tx.role.findUniqueOrThrow({
          where: { name: 'STUDENT' },
          select: { id: true },
        });
        user = await tx.user.create({
          data: {
            phoneE164: input.phoneE164,
            status: 'PENDING_APPROVAL',
            phoneVerifiedAt: now,
            statusChangedAt: now,
            roles: { create: { roleId: studentRole.id } },
          },
          select: userSelect,
        });
        newAccount = true;
        await writeAuditLog(tx, {
          actor: { userId: user.id },
          action: AuditAction.ACCOUNT_REGISTERED,
          target: { type: AuditTarget.USER, id: user.id },
          after: { status: 'PENDING_APPROVAL', roles: ['STUDENT'] },
        });
        await this.deps.outbox.write(tx, ctx, {
          type: OutboxEventType.REGISTRATION_SUBMITTED,
          aggregateType: AuditTarget.USER,
          aggregateId: user.id,
          payload: { userId: user.id },
        });
      }

      if (isBlocked(user.status)) {
        throw new AccountNotActiveError(user.status, user.statusReason);
      }
      const scope = user.status === 'ACTIVE' ? 'FULL' : 'STATUS_ONLY';

      const existing = await tx.session.findFirst({
        where: { userId: user.id, revokedAt: null },
        select: { id: true, scope: true, expiresAt: true },
      });
      if (existing) {
        if (existing.expiresAt <= now) {
          // Expired but never marked: tidy it up so it no longer counts as active.
          await revokeSession(tx, existing.id, { reason: 'EXPIRED', now });
        } else if (existing.scope === 'STATUS_ONLY') {
          await revokeSession(tx, existing.id, {
            reason: user.status === 'ACTIVE' ? 'ACCOUNT_STATUS_CHANGED' : 'SUPERSEDED',
            now,
          });
        } else {
          throw activeSessionExists();
        }
      }

      const device = await tx.device.create({
        data: {
          userId: user.id,
          platform: input.device.platform,
          model: input.device.model ?? null,
          osVersion: input.device.osVersion ?? null,
          appVersion: input.device.appVersion ?? null,
          firstSeenAt: now,
          lastSeenAt: now,
        },
        select: { id: true },
      });
      const session = await tx.session.create({
        data: {
          userId: user.id,
          deviceId: device.id,
          scope,
          refreshTokenHash: refresh.hash,
          expiresAt: refreshTokenExpiresAt,
          createdAt: now,
        },
        select: { id: true, scope: true, expiresAt: true },
      });
      await tx.user.update({
        where: { id: user.id },
        data: {
          ...(user.phoneVerifiedAt ? {} : { phoneVerifiedAt: now }),
          ...(scope === 'FULL' ? { lastSignedInAt: now } : {}),
        },
      });
      return { user, session, newAccount };
    });

    const access = await this.deps.accessTokens.sign({
      userId: result.user.id,
      sessionId: result.session.id,
    });
    const { user, session } = result;
    return {
      newAccount: result.newAccount,
      tokens: {
        accessToken: access.token,
        accessTokenExpiresAt: access.expiresAt,
        refreshToken: refresh.token,
        refreshTokenExpiresAt,
      },
      me: {
        user: {
          id: user.id,
          name: user.name,
          phoneE164: user.phoneE164,
          status: user.status,
          roles: sortRoles(user.roles.map((entry) => entry.role.name)),
          createdAt: user.createdAt,
        },
        session,
      },
    };
  }

  /** Swaps a refresh token for a new pair (rotation). */
  async refresh(input: {
    refreshToken: string;
    ip: string;
    requestId?: string;
  }): Promise<IssuedTokens> {
    const { db } = this.deps;
    const hash = this.deps.refreshTokens.hash(input.refreshToken);
    const session = await db.session.findFirst({
      where: { OR: [{ refreshTokenHash: hash }, { previousRefreshTokenHash: hash }] },
      select: {
        id: true,
        userId: true,
        deviceId: true,
        expiresAt: true,
        revokedAt: true,
        revocationReason: true,
        refreshTokenHash: true,
        rotationCount: true,
        user: { select: { status: true, statusReason: true } },
      },
    });

    await this.deps.limiter.enforce('session_refresh', {
      session: session?.id ?? `unknown-token:${hash.slice(0, 16)}`,
      ip: input.ip,
    });

    if (!session) throw signedOut();
    if (session.revokedAt) throw signedOut(session.revocationReason);
    if (session.refreshTokenHash !== hash) {
      // The token was already swapped for a newer one: someone is replaying it.
      await this.handleReuse(session, input);
      throw signedOut('REFRESH_TOKEN_REUSE');
    }

    const now = this.now();
    if (session.expiresAt <= now) {
      await revokeSession(db, session.id, { reason: 'EXPIRED', now });
      throw new UnauthenticatedError(
        'Your session has expired. Please sign in again.',
        ErrorCode.SESSION_EXPIRED,
      );
    }
    if (isBlocked(session.user.status)) {
      // Backstop: changing the status already revokes the session (account-status.ts).
      await revokeSession(db, session.id, {
        reason: revocationReasonFor(session.user.status),
        now,
      });
      throw new AccountNotActiveError(session.user.status, session.user.statusReason);
    }

    const next = this.deps.refreshTokens.generate();
    const rotated = await db.session.updateMany({
      where: { id: session.id, refreshTokenHash: hash, revokedAt: null },
      data: {
        refreshTokenHash: next.hash,
        previousRefreshTokenHash: hash,
        rotationCount: { increment: 1 },
        lastRotatedAt: now,
      },
    });
    if (rotated.count === 0) {
      // Another request rotated the same token a moment ago (or revoked the session). Two uses
      // of one refresh token is reuse by definition; the app's single-flight refresh avoids it.
      await this.handleReuse(session, input);
      throw signedOut('REFRESH_TOKEN_REUSE');
    }
    if (session.deviceId) {
      await db.device.update({ where: { id: session.deviceId }, data: { lastSeenAt: now } });
    }

    const access = await this.deps.accessTokens.sign({
      userId: session.userId,
      sessionId: session.id,
    });
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      refreshToken: next.token,
      refreshTokenExpiresAt: session.expiresAt,
    };
  }

  /** Signs out the current session. Safe to call twice. */
  async logout(sessionId: string): Promise<void> {
    await revokeSession(this.deps.db, sessionId, { reason: 'LOGOUT', now: this.now() });
  }

  private async handleReuse(
    session: { id: string; userId: string; rotationCount: number },
    input: { ip: string; requestId?: string },
  ): Promise<void> {
    const now = this.now();
    await withTransaction(this.deps, async (tx) => {
      const revoked = await revokeSession(tx, session.id, { reason: 'REFRESH_TOKEN_REUSE', now });
      if (!revoked) return; // Already revoked: recorded the first time.
      await this.deps.securityEvents.record(tx, {
        type: SecurityEventType.REFRESH_TOKEN_REUSE,
        severity: 'WARNING',
        userId: session.userId,
        sessionId: session.id,
        ip: input.ip,
        ...(input.requestId ? { requestId: input.requestId } : {}),
        metadata: { rotationCount: session.rotationCount },
      });
    });
  }
}

function isBlocked(
  status: AccountStatus,
): status is Exclude<BlockedAccountStatus, 'PENDING_APPROVAL'> {
  return status === 'REJECTED' || status === 'SUSPENDED' || status === 'DEACTIVATED';
}

/** The revocation reason recorded when an account's status ends its session. */
export function revocationReasonFor(status: AccountStatus): SessionRevocationReason {
  if (status === 'SUSPENDED') return 'ACCOUNT_SUSPENDED';
  if (status === 'DEACTIVATED') return 'ACCOUNT_DEACTIVATED';
  return 'ACCOUNT_STATUS_CHANGED';
}

function activeSessionExists(): ConflictError {
  return new ConflictError(
    'You are already signed in on another device. Contact the school to sign out your other device.',
    ErrorCode.ACTIVE_SESSION_EXISTS,
  );
}

function signedOut(reason?: SessionRevocationReason | null): UnauthenticatedError {
  return new UnauthenticatedError(
    reason === 'REFRESH_TOKEN_REUSE'
      ? 'For your security you have been signed out. Please sign in again.'
      : 'You have been signed out. Please sign in again.',
    ErrorCode.SESSION_REVOKED,
    reason ? { reason } : null,
  );
}
