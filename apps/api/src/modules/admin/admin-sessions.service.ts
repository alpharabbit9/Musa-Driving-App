import type { Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../../shared/audit/audit-log.js';
import { NotFoundError, UnprocessableError } from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { findPage, type Page, type PageQuery } from '../../shared/http/pagination.js';
import { revokeSession } from '../auth/session-revocation.js';
import type { AdminActor } from './admin-users.service.js';
import type { SessionsQuery } from './admin.schemas.js';
import {
  activeSessionWhere,
  sessionSelect,
  toSessionView,
  type AdminSessionView,
} from './admin-views.js';
import type { AccessChanged } from '../meetings/room-guard.js';

/**
 * Device & Session Management (plan.md A8, D4). Students have at most one active session, staff
 * one in the app and one on the website; a person who lost their phone can't sign in elsewhere until an admin revokes the old session
 * here. Revocation is immediate: the next request with that session's token fails.
 */

export interface AdminSessionAction {
  changed: boolean;
  session: AdminSessionView;
}

export class AdminSessionsService {
  private readonly now: () => Date;

  constructor(
    private readonly deps: {
      db: Database;
      logger: AppLogger;
      /** Takes the signed-out person out of any live class they're in. */
      accessChanged?: AccessChanged;
      now?: () => Date;
    },
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  async listSessions(query: SessionsQuery): Promise<Page<AdminSessionView>> {
    const now = this.now();
    const where: Prisma.SessionWhereInput = {
      ...(query.status === 'active' ? activeSessionWhere(now) : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.platform ? { device: { platform: query.platform } } : {}),
    };
    return this.page(query, where, now);
  }

  /** Every session a user has had, newest first (the history stays after revocation). */
  async listUserSessions(userId: string, query: PageQuery): Promise<Page<AdminSessionView>> {
    const user = await this.deps.db.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) throw new NotFoundError('No account with this id.');
    return this.page(query, { userId }, this.now());
  }

  async revoke(sessionId: string, actor: AdminActor): Promise<AdminSessionAction> {
    if (sessionId === actor.sessionId) {
      throw new UnprocessableError(
        "This is the session you're using now. Sign out instead.",
        ErrorCode.SELF_ACTION_NOT_ALLOWED,
      );
    }
    const now = this.now();
    const changed = await withTransaction(this.deps, async (tx) => {
      const session = await tx.session.findUnique({
        where: { id: sessionId },
        select: { id: true, userId: true, scope: true },
      });
      if (!session) throw new NotFoundError('No session with this id.');
      // Only an active session changes; revoking twice is a no-op with no second audit row.
      const revoked = await revokeSession(tx, sessionId, {
        reason: 'ADMIN_REVOKED',
        now,
        revokedById: actor.userId,
      });
      if (!revoked) return false;
      await writeAuditLog(tx, {
        actor: { userId: actor.userId },
        action: AuditAction.SESSION_REVOKED,
        target: { type: AuditTarget.SESSION, id: sessionId },
        after: { revocationReason: 'ADMIN_REVOKED' },
        metadata: { userId: session.userId, scope: session.scope },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      });
      return true;
    });
    const row = await this.deps.db.session.findUniqueOrThrow({
      where: { id: sessionId },
      select: sessionSelect,
    });
    if (changed) await this.deps.accessChanged?.(row.user.id);
    return { changed, session: toSessionView(row, now) };
  }

  private page(
    query: PageQuery,
    where: Prisma.SessionWhereInput,
    now: Date,
  ): Promise<Page<AdminSessionView>> {
    return findPage(query, where, {
      count: (w) => this.deps.db.session.count({ where: w }),
      find: async (w, skip, take) =>
        (
          await this.deps.db.session.findMany({
            where: w,
            select: sessionSelect,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            skip,
            take,
          })
        ).map((row) => toSessionView(row, now)),
    });
  }
}
