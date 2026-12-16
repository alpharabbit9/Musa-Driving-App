import type { Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { OutboxEventType, type OutboxWriter } from '../../infrastructure/outbox/outbox.js';
import type { PushProviderName } from '../../infrastructure/push/push-provider.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../../shared/audit/audit-log.js';
import { NotFoundError, UnprocessableError } from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { findPage, type Page, type PageQuery } from '../../shared/http/pagination.js';
import {
  PLATFORM_SETTING_DEFAULTS,
  readPlatformSettings,
  SETTING_KEYS,
  SETTING_LIMITS,
  type SettingKey,
} from '../../shared/settings/platform-settings.js';
import type { CreateAnnouncementBody, UpdateSettingsBody } from './admin-notifications.schemas.js';
import type { AdminActor } from './admin-users.service.js';

/**
 * Admin tools from plan.md Phase 7: announcements and their delivery status (A7), the push
 * summary, and platform settings (A5). Mounted behind the admin router (ADMIN only).
 */

export interface DeliveryStats {
  recipients: number;
  read: number;
  pushed: number;
  pending: number;
  failed: number;
  noPush: number;
}

export interface AnnouncementView {
  id: string;
  title: string;
  body: string;
  audience: 'EVERYONE' | 'STUDENTS' | 'INSTRUCTORS' | 'GROUP';
  group: { id: string; name: string } | null;
  createdBy: { id: string; name: string | null };
  createdAt: Date;
  dispatchedAt: Date | null;
  stats: DeliveryStats;
}

const announcementSelect = {
  id: true,
  title: true,
  body: true,
  audience: true,
  createdAt: true,
  dispatchedAt: true,
  group: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} as const satisfies Prisma.AnnouncementSelect;

type AnnouncementRow = Prisma.AnnouncementGetPayload<{ select: typeof announcementSelect }>;

const EMPTY_STATS: DeliveryStats = {
  recipients: 0,
  read: 0,
  pushed: 0,
  pending: 0,
  failed: 0,
  noPush: 0,
};

export interface AdminNotificationsDeps {
  db: Database;
  logger: AppLogger;
  outbox: OutboxWriter;
  pushProvider: PushProviderName;
  /** LiveKit is configured, so video can be switched on (plan.md Phase 10). */
  videoAvailable: boolean;
  now?: () => Date;
}

export class AdminNotificationsService {
  private readonly now: () => Date;

  constructor(private readonly deps: AdminNotificationsDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  // Announcements (A7) ------------------------------------------------------------------------

  async createAnnouncement(
    body: CreateAnnouncementBody,
    actor: AdminActor,
  ): Promise<AnnouncementView> {
    if (body.groupId) {
      const group = await this.deps.db.group.findUnique({
        where: { id: body.groupId },
        select: { status: true },
      });
      if (!group) throw new NotFoundError('That group doesn’t exist.');
      if (group.status !== 'ACTIVE') {
        throw new UnprocessableError('That group is archived, so it has nobody to tell.');
      }
    }
    const id = await withTransaction(this.deps, async (tx, ctx) => {
      const row = await tx.announcement.create({
        data: {
          title: body.title,
          body: body.body,
          audience: body.audience,
          groupId: body.groupId ?? null,
          createdById: actor.userId,
          createdAt: this.now(),
        },
        select: { id: true },
      });
      await writeAuditLog(tx, {
        actor: { userId: actor.userId },
        action: AuditAction.ANNOUNCEMENT_SENT,
        target: { type: AuditTarget.ANNOUNCEMENT, id: row.id },
        after: { title: body.title, audience: body.audience, groupId: body.groupId ?? null },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      });
      await this.deps.outbox.write(tx, ctx, {
        type: OutboxEventType.ANNOUNCEMENT_CREATED,
        aggregateType: 'announcement',
        aggregateId: row.id,
        payload: { announcementId: row.id },
      });
      return row.id;
    });
    return this.getAnnouncement(id);
  }

  async listAnnouncements(query: PageQuery): Promise<Page<AnnouncementView>> {
    const db = this.deps.db;
    const page = await findPage(
      query,
      {},
      {
        count: () => db.announcement.count(),
        find: (_where, skip, take) =>
          db.announcement.findMany({
            select: announcementSelect,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            skip,
            take,
          }),
      },
    );
    const stats = await this.stats(page.items.map((item) => item.id));
    return {
      items: page.items.map((row) => toView(row, stats.get(row.id))),
      meta: page.meta,
    };
  }

  async getAnnouncement(id: string): Promise<AnnouncementView> {
    const row = await this.deps.db.announcement.findUnique({
      where: { id },
      select: announcementSelect,
    });
    if (!row) throw new NotFoundError('That announcement doesn’t exist.');
    const stats = await this.stats([id]);
    return toView(row, stats.get(id));
  }

  /**
   * Per announcement, counted per person: pushed if any of their phones accepted it, failed
   * if every attempt failed, no push if nothing was attempted (muted, no phone, push off).
   */
  private async stats(ids: string[]): Promise<Map<string, DeliveryStats>> {
    const result = new Map<string, DeliveryStats>();
    if (ids.length === 0) return result;
    const rows = await this.deps.db.$queryRaw<
      {
        announcement_id: string;
        recipients: bigint;
        read: bigint;
        pushed: bigint;
        pending: bigint;
        failed: bigint;
        no_push: bigint;
      }[]
    >`
      WITH per_person AS (
        SELECT n.announcement_id, n.read_at,
          count(d.id) FILTER (WHERE d.status = 'SENT') AS sent,
          count(d.id) FILTER (WHERE d.status = 'PENDING') AS pending,
          count(d.id) FILTER (WHERE d.status = 'FAILED') AS failed
        FROM notifications n
        LEFT JOIN notification_deliveries d ON d.notification_id = n.id
        WHERE n.announcement_id = ANY(${ids}::uuid[])
        GROUP BY n.id
      )
      SELECT announcement_id,
        count(*) AS recipients,
        count(*) FILTER (WHERE read_at IS NOT NULL) AS read,
        count(*) FILTER (WHERE sent > 0) AS pushed,
        count(*) FILTER (WHERE sent = 0 AND pending > 0) AS pending,
        count(*) FILTER (WHERE sent = 0 AND pending = 0 AND failed > 0) AS failed,
        count(*) FILTER (WHERE sent = 0 AND pending = 0 AND failed = 0) AS no_push
      FROM per_person GROUP BY announcement_id`;
    for (const row of rows) {
      result.set(row.announcement_id, {
        recipients: Number(row.recipients),
        read: Number(row.read),
        pushed: Number(row.pushed),
        pending: Number(row.pending),
        failed: Number(row.failed),
        noPush: Number(row.no_push),
      });
    }
    return result;
  }

  /** Push health at a glance (A7): is push configured, and how did the last week go. */
  async summary() {
    const db = this.deps.db;
    const since = new Date(this.now().getTime() - 7 * 24 * 3600 * 1000);
    const [notifications, byStatus, activeDevices] = await Promise.all([
      db.notification.count({ where: { createdAt: { gte: since } } }),
      db.notificationDelivery.groupBy({
        by: ['status'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
      }),
      db.pushToken.count({ where: { invalidatedAt: null } }),
    ]);
    const count = (status: string) =>
      byStatus.find((row) => row.status === status)?._count._all ?? 0;
    return {
      pushProvider: this.deps.pushProvider,
      last7Days: {
        notifications,
        pushSent: count('SENT'),
        pushPending: count('PENDING'),
        pushFailed: count('FAILED'),
        pushSkipped: count('SKIPPED'),
      },
      activeDevices,
    };
  }

  // Platform settings (A5) --------------------------------------------------------------------

  async getSettings() {
    const stored = await readPlatformSettings(this.deps.db);
    const byIds = [
      ...new Set(
        Object.values(stored.updated)
          .map((entry) => entry.byId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const people = await this.deps.db.user.findMany({
      where: { id: { in: byIds } },
      select: { id: true, name: true },
    });
    const updated: Record<string, { at: Date; by: { id: string; name: string | null } | null }> =
      {};
    for (const [key, entry] of Object.entries(stored.updated)) {
      updated[key] = {
        at: entry.at,
        by: people.find((person) => person.id === entry.byId) ?? null,
      };
    }
    return {
      values: stored.values,
      defaults: PLATFORM_SETTING_DEFAULTS,
      updated,
      limits: SETTING_LIMITS,
      videoAvailable: this.deps.videoAvailable,
    };
  }

  /** Saves only what changed; one audit row per changed setting. */
  async updateSettings(changes: UpdateSettingsBody, actor: AdminActor) {
    if (changes.videoEnabled === true && !this.deps.videoAvailable) {
      throw new UnprocessableError(
        'Video isn’t set up on this server yet, so it can’t be turned on.',
        ErrorCode.UNPROCESSABLE,
        { setting: 'videoEnabled' },
      );
    }
    await withTransaction(this.deps, async (tx, ctx) => {
      // Serialises concurrent edits: one admin's save can't silently undo another's.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform_settings'))`;
      const { values: before } = await readPlatformSettings(tx);
      const changed: SettingKey[] = [];
      for (const key of SETTING_KEYS) {
        const next = changes[key];
        if (next === undefined) continue;
        if (JSON.stringify(next) === JSON.stringify(before[key])) continue;
        changed.push(key);
        await tx.platformSetting.upsert({
          where: { key },
          create: { key, value: next as Prisma.InputJsonValue, updatedById: actor.userId },
          update: { value: next as Prisma.InputJsonValue, updatedById: actor.userId },
        });
        await writeAuditLog(tx, {
          actor: { userId: actor.userId },
          action: AuditAction.PLATFORM_SETTING_UPDATED,
          target: { type: AuditTarget.PLATFORM_SETTING, id: key },
          before: { [key]: before[key] },
          after: { [key]: next },
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        });
      }
      if (changed.includes('attendanceThresholdPercent') && changes.attendanceThresholdPercent) {
        // Results still "pending" only because no minimum was set get decided by the attendance
        // clean-up job within a few minutes. Results already decided keep the minimum they were
        // judged against: changing it later doesn't rewrite past classes.
        await tx.$executeRaw`
          UPDATE meetings SET attendance_calculated_at = NULL
          WHERE status = 'ENDED' AND id IN (
            SELECT DISTINCT meeting_id FROM attendance_summaries WHERE threshold_percent IS NULL
          )`;
      }
      if (changed.length > 0) {
        await this.deps.outbox.write(tx, ctx, {
          type: OutboxEventType.PLATFORM_SETTINGS_UPDATED,
          aggregateType: 'platform_settings',
          aggregateId: 'platform',
          payload: { keys: changed },
        });
      }
    });
    return this.getSettings();
  }
}

function toView(row: AnnouncementRow, stats: DeliveryStats | undefined): AnnouncementView {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    audience: row.audience,
    group: row.group,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    dispatchedAt: row.dispatchedAt,
    stats: stats ?? EMPTY_STATS,
  };
}
