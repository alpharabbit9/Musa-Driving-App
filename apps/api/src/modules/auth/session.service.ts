import type {
  AccountStatus,
  DevicePlatform,
  RoleName,
  SessionClient,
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
import type { AccessChanged } from '../meetings/room-guard.js';

/**
 * Sessions (ADR-002, ADR-006).
 *
 * - Students: one active session, in the app or on the website. Instructors and admins: one in
 *   the app and one on the website, together. Two partial unique indexes enforce it
 *   (`sessions_one_active_per_user_uq`, `sessions_one_active_per_client_uq`). A sign-in beyond
 *   that gets 409 ACTIVE_SESSION_EXISTS; it never replaces the first (lost devices: admin only,
 *   D4).
 * - STATUS_ONLY sessions (accounts waiting for approval) grant no platform access, so a newer
 *   sign-in replaces them instead of being blocked.
 * - Refresh tokens rotate on every use. Presenting the previous token again is reuse: the
 *   session is revoked and a security event recorded.
 * - Website sessions (Phase 13) count as a student's one active session too. Their cookie token is not
 *   rotated (two tabs would look like reuse), so they last 14 days instead of 30, and one that
 *   hasn't refreshed for 30 minutes is taken as closed: a new sign-in replaces it.
 * - App and website refresh tokens only work on their own routes.
 */

/** How long a website sign-in lasts (ADR-006 amendment). */
export const WEB_SESSION_DAYS = 14;
/** A website session not refreshed for this long can be replaced (ADR-002 amendment). */
export const WEB_TAKEOVER_MINUTES = 30;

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
  /** Takes someone who lost access out of any live class they're in. */
  accessChanged?: AccessChanged;
  now?: () => Date;
}

const ACTIVE_SESSION_INDEXES = [
  'sessions_one_active_per_user_uq',
  'sessions_one_active_per_client_uq',
];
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

const refreshSelect = {
  id: true,
  userId: true,
  deviceId: true,
  client: true,
  expiresAt: true,
  revokedAt: true,
  revocationReason: true,
  user: { select: { status: true, statusReason: true } },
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
  async signIn(input: {
    phoneE164: string;
    device: DeviceInput;
    /** Where the session lives. The app unless the website's own route says otherwise. */
    client?: SessionClient;
  }): Promise<SignInResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.signInOnce(input);
      } catch (err) {
        if (ACTIVE_SESSION_INDEXES.some((index) => isUniqueViolation(err, index))) {
          // Another sign-in for the same account committed first. The row lock below makes this
          // rare; the indexes are what guarantee it.
          const winner = await this.deps.db.session.findFirst({
            where: { user: { phoneE164: input.phoneE164 }, revokedAt: null },
            select: { client: true },
          });
          throw activeSessionExists(winner?.client ?? 'APP');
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
    client?: SessionClient;
  }): Promise<SignInResult> {
    const now = this.now();
    const client = input.client ?? 'APP';
    const refresh = this.deps.refreshTokens.generate();
    const days = client === 'WEB' ? WEB_SESSION_DAYS : this.deps.settings.refreshTokenTtlDays;
    const refreshTokenExpiresAt = new Date(now.getTime() + days * DAY_MS);

    const result = await withTransaction(this.deps, async (tx, ctx) => {
      // One sign-in at a time per account, and never while an admin is changing its roles.
      await tx.$queryRaw`
        SELECT id FROM users WHERE phone_e164 = ${input.phoneE164} FOR NO KEY UPDATE`;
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

      const staff = isStaff(user.roles.map((entry) => entry.role.name));

      const open = await tx.session.findMany({
        where: { userId: user.id, revokedAt: null },
        select: {
          id: true,
          scope: true,
          client: true,
          expiresAt: true,
          createdAt: true,
          lastRefreshedAt: true,
        },
      });
      for (const existing of open) {
        if (existing.expiresAt <= now) {
          // Expired but never marked: tidy it up so it no longer counts as active.
          await revokeSession(tx, existing.id, { reason: 'EXPIRED', now });
        } else if (existing.scope === 'STATUS_ONLY') {
          await revokeSession(tx, existing.id, {
            reason: user.status === 'ACTIVE' ? 'ACCOUNT_STATUS_CHANGED' : 'SUPERSEDED',
            now,
          });
        } else if (isClosedWebSession(existing, now)) {
          // Staff keep a quiet website session when it's the app they are signing in to.
          if (staff && client !== 'WEB') continue;
          await revokeSession(tx, existing.id, { reason: 'SUPERSEDED', now });
        } else if (!staff || existing.client === client) {
          throw activeSessionExists(existing.client);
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
          client,
          staff,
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
        ...refreshSelect,
        refreshTokenHash: true,
        rotationCount: true,
      },
    });

    await this.deps.limiter.enforce('session_refresh', {
      session: session?.id ?? `unknown-token:${hash.slice(0, 16)}`,
      ip: input.ip,
    });

    // A website token here is as good as unknown; the website session itself is left alone.
    if (!session || session.client === 'WEB') throw signedOut();
    if (session.revokedAt) throw signedOut(session.revocationReason);
    if (session.refreshTokenHash !== hash) {
      // The token was already swapped for a newer one: someone is replaying it.
      await this.handleReuse(session, input);
      throw signedOut('REFRESH_TOKEN_REUSE');
    }

    const now = this.now();
    await this.assertUsable(session, now);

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

  /**
   * A new access token for the website's cookie. The refresh token stays the same; what moves is
   * `lastRefreshedAt`, which says the page is still open.
   */
  async refreshWeb(input: { refreshToken: string; ip: string }): Promise<{
    accessToken: string;
    accessTokenExpiresAt: Date;
    userId: string;
    sessionId: string;
  }> {
    const { db } = this.deps;
    const hash = this.deps.refreshTokens.hash(input.refreshToken);
    const session = await db.session.findFirst({
      where: { refreshTokenHash: hash, client: 'WEB' },
      select: refreshSelect,
    });
    await this.deps.limiter.enforce('web_session_refresh', {
      session: session?.id ?? `unknown-token:${hash.slice(0, 16)}`,
      ip: input.ip,
    });
    if (!session) throw signedOut();
    if (session.revokedAt) throw signedOut(session.revocationReason);

    const now = this.now();
    await this.assertUsable(session, now);
    // Only while it is still the active one: a sign-in elsewhere may have replaced it just now.
    const touched = await db.session.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { lastRefreshedAt: now },
    });
    if (touched.count === 0) throw signedOut('SUPERSEDED');
    if (session.deviceId) {
      await db.device.update({ where: { id: session.deviceId }, data: { lastSeenAt: now } });
    }
    const ids = { userId: session.userId, sessionId: session.id };
    const access = await this.deps.accessTokens.sign(ids);
    return { accessToken: access.token, accessTokenExpiresAt: access.expiresAt, ...ids };
  }

  /** Signs the website out by its cookie. Unknown and app tokens change nothing. */
  async logoutWeb(refreshToken: string): Promise<void> {
    const session = await this.deps.db.session.findFirst({
      where: {
        refreshTokenHash: this.deps.refreshTokens.hash(refreshToken),
        client: 'WEB',
        revokedAt: null,
      },
      select: { id: true },
    });
    if (session) await this.logout(session.id);
  }

  /** Refuses (and closes) a session that has expired or whose account is blocked. */
  private async assertUsable(
    session: {
      id: string;
      expiresAt: Date;
      user: { status: AccountStatus; statusReason: string | null };
    },
    now: Date,
  ): Promise<void> {
    if (session.expiresAt <= now) {
      await revokeSession(this.deps.db, session.id, { reason: 'EXPIRED', now });
      throw new UnauthenticatedError(
        'Your session has expired. Please sign in again.',
        ErrorCode.SESSION_EXPIRED,
      );
    }
    if (isBlocked(session.user.status)) {
      // Backstop: changing the status already revokes the session (account-status.ts).
      await revokeSession(this.deps.db, session.id, {
        reason: revocationReasonFor(session.user.status),
        now,
      });
      throw new AccountNotActiveError(session.user.status, session.user.statusReason);
    }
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
    await this.deps.accessChanged?.(session.userId);
  }
}

/** Who may be signed in on the app and the website at the same time (ADR-002 amendment). */
export function isStaff(roles: readonly RoleName[]): boolean {
  return roles.includes('INSTRUCTOR') || roles.includes('ADMIN');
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

/** An open website page refreshes well within the window, so a silent one has been closed. */
function isClosedWebSession(
  session: { client: SessionClient; createdAt: Date; lastRefreshedAt: Date | null },
  now: Date,
): boolean {
  const lastOpen = session.lastRefreshedAt ?? session.createdAt;
  return (
    session.client === 'WEB' && now.getTime() - lastOpen.getTime() >= WEB_TAKEOVER_MINUTES * 60_000
  );
}

function activeSessionExists(signedInOn: SessionClient): ConflictError {
  return new ConflictError(
    signedInOn === 'WEB'
      ? 'You are signed in on the join website. Sign out there, or close it and try again in 30 minutes.'
      : 'You are already signed in on another device. Contact the school to sign out your other device.',
    ErrorCode.ACTIVE_SESSION_EXISTS,
    { signedInOn },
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
