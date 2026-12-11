import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import type { AuthContext } from '../../shared/auth/auth-context.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { findPage, type Page } from '../../shared/http/pagination.js';
import type {
  NotificationPreferences,
  NotificationsQuery,
  PushTokenBody,
  UpdatePreferencesBody,
} from './notifications.schemas.js';

/**
 * The signed-in person's own notifications, push tokens and push preferences (plan.md
 * Phase 7). Everything is scoped to `auth.userId`: someone else's notification answers 404.
 */

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  meetingId: string | null;
  announcementId: string | null;
  readAt: Date | null;
  createdAt: Date;
}

const select = {
  id: true,
  type: true,
  title: true,
  body: true,
  data: true,
  announcementId: true,
  readAt: true,
  createdAt: true,
} as const;

function toView(row: {
  id: string;
  type: string;
  title: string;
  body: string;
  data: unknown;
  announcementId: string | null;
  readAt: Date | null;
  createdAt: Date;
}): NotificationView {
  const data = (row.data ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    meetingId: typeof data['meetingId'] === 'string' ? data['meetingId'] : null,
    announcementId: row.announcementId,
    readAt: row.readAt,
    createdAt: row.createdAt,
  };
}

export interface NotificationsDeps {
  db: Database;
  logger: AppLogger;
  now?: () => Date;
}

export class NotificationsService {
  private readonly now: () => Date;

  constructor(private readonly deps: NotificationsDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async list(
    auth: AuthContext,
    query: NotificationsQuery,
  ): Promise<{ page: Page<NotificationView>; unread: number }> {
    const db = this.deps.db;
    const where = { userId: auth.userId, ...(query.unread ? { readAt: null } : {}) };
    const [page, unread] = await Promise.all([
      findPage(query, where, {
        count: (w) => db.notification.count({ where: w }),
        find: (w, skip, take) =>
          db.notification.findMany({
            where: w,
            select,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            skip,
            take,
          }),
      }),
      this.unreadCount(auth),
    ]);
    return { page: { items: page.items.map(toView), meta: page.meta }, unread };
  }

  unreadCount(auth: AuthContext): Promise<number> {
    return this.deps.db.notification.count({ where: { userId: auth.userId, readAt: null } });
  }

  /** Idempotent: reading it again keeps the first read time. */
  async markRead(auth: AuthContext, notificationId: string): Promise<NotificationView> {
    await this.deps.db.notification.updateMany({
      where: { id: notificationId, userId: auth.userId, readAt: null },
      data: { readAt: this.now() },
    });
    const row = await this.deps.db.notification.findFirst({
      where: { id: notificationId, userId: auth.userId },
      select,
    });
    if (!row) throw new NotFoundError('That notification doesn’t exist.');
    return toView(row);
  }

  async markAllRead(auth: AuthContext): Promise<{ updated: number }> {
    const result = await this.deps.db.notification.updateMany({
      where: { userId: auth.userId, readAt: null },
      data: { readAt: this.now() },
    });
    return { updated: result.count };
  }

  // Push tokens -------------------------------------------------------------------------------

  /**
   * Registers this install's FCM token for the caller. A token is unique: if another account
   * signed in on this phone before, the token moves to the caller. Older tokens of the same
   * device stop being used (FCM rotates them), so each phone gets each push once.
   */
  async registerPushToken(auth: AuthContext, body: PushTokenBody): Promise<{ registered: true }> {
    const now = this.now();
    await withTransaction(this.deps, async (tx) => {
      const session = await tx.session.findUnique({
        where: { id: auth.sessionId },
        select: { deviceId: true },
      });
      const deviceId = session?.deviceId ?? null;
      const token = await tx.pushToken.upsert({
        where: { token: body.token },
        create: { userId: auth.userId, deviceId, platform: body.platform, token: body.token },
        update: {
          userId: auth.userId,
          deviceId,
          platform: body.platform,
          lastSeenAt: now,
          invalidatedAt: null,
        },
        select: { id: true },
      });
      if (deviceId) {
        await tx.pushToken.updateMany({
          where: { deviceId, id: { not: token.id }, invalidatedAt: null },
          data: { invalidatedAt: now },
        });
      }
    });
    return { registered: true };
  }

  /** Stops pushes to this token (the person turned notifications off, or signs out). */
  async unregisterPushToken(auth: AuthContext, token: string): Promise<void> {
    await this.deps.db.pushToken.updateMany({
      where: { token, userId: auth.userId, invalidatedAt: null },
      data: { invalidatedAt: this.now() },
    });
  }

  // Preferences -------------------------------------------------------------------------------

  async preferences(auth: AuthContext): Promise<NotificationPreferences> {
    const user = await this.deps.db.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: { pushClassReminders: true, pushClassChanges: true, pushAnnouncements: true },
    });
    return {
      classReminders: user.pushClassReminders,
      classChanges: user.pushClassChanges,
      announcements: user.pushAnnouncements,
    };
  }

  async updatePreferences(
    auth: AuthContext,
    body: UpdatePreferencesBody,
  ): Promise<NotificationPreferences> {
    await this.deps.db.user.update({
      where: { id: auth.userId },
      data: {
        ...(body.classReminders === undefined ? {} : { pushClassReminders: body.classReminders }),
        ...(body.classChanges === undefined ? {} : { pushClassChanges: body.classChanges }),
        ...(body.announcements === undefined ? {} : { pushAnnouncements: body.announcements }),
      },
    });
    return this.preferences(auth);
  }
}
