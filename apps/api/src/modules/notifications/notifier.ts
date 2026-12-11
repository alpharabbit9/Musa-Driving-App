import type { Prisma } from '../../generated/prisma/client.js';
import type {
  DbClient,
  TransactionContext,
  Tx,
} from '../../infrastructure/database/transaction.js';
import { CATEGORY_OF, type NotificationContent } from './notification-content.js';

/**
 * Turns one piece of content into in-app notifications and push deliveries (plan.md Phase 7).
 *
 * - One `notifications` row per recipient. `dedupeKey(userId)` makes it idempotent: a key that
 *   already exists is skipped, so a job that runs twice notifies nobody twice.
 * - One `notification_deliveries` row per active push token. A muted category, or a person
 *   with no registered device, gets one SKIPPED row instead, so admins can see why nothing was
 *   pushed (A7 delivery status).
 * - Pushes are queued after commit (job id = delivery id). If that fails, the worker's sweep
 *   finds the PENDING delivery and queues it again.
 */

/** Queues push sends. BullMQ in the worker; a recorder in tests. */
export interface PushQueue {
  enqueue(deliveryIds: string[]): Promise<void>;
}

export interface NotifyInput {
  recipients: Iterable<string>;
  content: NotificationContent;
  dedupeKey: (userId: string) => string;
  announcementId?: string;
}

const CHUNK = 500;

export class Notifier {
  constructor(private readonly pushQueue: PushQueue) {}

  /** Returns the number of notifications created (recipients already notified are skipped). */
  async notify(tx: Tx, ctx: TransactionContext, input: NotifyInput): Promise<number> {
    const recipients = [...new Set(input.recipients)];
    let created = 0;
    const pending: string[] = [];
    for (let i = 0; i < recipients.length; i += CHUNK) {
      const chunk = recipients.slice(i, i + CHUNK);
      const result = await this.notifyChunk(tx, chunk, input);
      created += result.created;
      pending.push(...result.pending);
    }
    if (pending.length > 0) {
      ctx.afterCommit(() => this.pushQueue.enqueue(pending));
    }
    return created;
  }

  private async notifyChunk(
    tx: Tx,
    userIds: string[],
    input: NotifyInput,
  ): Promise<{ created: number; pending: string[] }> {
    const { content } = input;
    const rows = await tx.notification.createManyAndReturn({
      data: userIds.map((userId) => ({
        userId,
        type: content.type,
        title: content.title,
        body: content.body,
        data: content.data,
        dedupeKey: input.dedupeKey(userId),
        announcementId: input.announcementId ?? null,
      })),
      skipDuplicates: true,
      select: { id: true, userId: true },
    });
    if (rows.length === 0) return { created: 0, pending: [] };

    const created = rows.map((row) => row.userId);
    const [tokens, muted] = await Promise.all([
      tx.pushToken.findMany({
        where: { userId: { in: created }, invalidatedAt: null },
        select: { id: true, userId: true },
      }),
      mutedUsers(tx, created, content),
    ]);
    const tokensByUser = new Map<string, string[]>();
    for (const token of tokens) {
      tokensByUser.set(token.userId, [...(tokensByUser.get(token.userId) ?? []), token.id]);
    }

    const deliveries: Prisma.NotificationDeliveryCreateManyInput[] = [];
    for (const row of rows) {
      const userTokens = tokensByUser.get(row.userId) ?? [];
      if (muted.has(row.userId)) {
        deliveries.push(skipped(row.id, 'MUTED'));
      } else if (userTokens.length === 0) {
        deliveries.push(skipped(row.id, 'NO_DEVICE'));
      } else {
        for (const pushTokenId of userTokens) {
          deliveries.push({ notificationId: row.id, channel: 'PUSH', pushTokenId });
        }
      }
    }
    const saved = await tx.notificationDelivery.createManyAndReturn({
      data: deliveries,
      select: { id: true, status: true },
    });
    return {
      created: rows.length,
      pending: saved.filter((d) => d.status === 'PENDING').map((d) => d.id),
    };
  }
}

function skipped(
  notificationId: string,
  errorCode: 'MUTED' | 'NO_DEVICE',
): Prisma.NotificationDeliveryCreateManyInput {
  return { notificationId, channel: 'PUSH', status: 'SKIPPED', errorCode };
}

/** People who switched off push for this content's category. */
async function mutedUsers(
  db: DbClient,
  userIds: string[],
  content: NotificationContent,
): Promise<Set<string>> {
  const category = CATEGORY_OF[content.type];
  if (category === 'account') return new Set();
  const field =
    category === 'reminders'
      ? 'pushClassReminders'
      : category === 'changes'
        ? 'pushClassChanges'
        : 'pushAnnouncements';
  const rows = await db.user.findMany({
    where: { id: { in: userIds }, [field]: false },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

// Recipients ----------------------------------------------------------------------------------
// Only ACTIVE accounts receive class and announcement notifications.

/** Active students actively enrolled in the group (the group must be active). */
export async function groupStudents(db: DbClient, groupId: string): Promise<string[]> {
  const rows = await db.enrollment.findMany({
    where: {
      groupId,
      status: 'ACTIVE',
      group: { status: 'ACTIVE' },
      student: { status: 'ACTIVE' },
    },
    select: { studentId: true },
  });
  return rows.map((row) => row.studentId);
}

/** Active instructors assigned to the group. */
export async function groupInstructors(db: DbClient, groupId: string): Promise<string[]> {
  const rows = await db.instructorAssignment.findMany({
    where: { groupId, status: 'ACTIVE', instructor: { status: 'ACTIVE' } },
    select: { instructorId: true },
  });
  return rows.map((row) => row.instructorId);
}

/** Active accounts, optionally only those with one role. */
export async function activeUsers(
  db: DbClient,
  role?: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN',
): Promise<string[]> {
  const rows = await db.user.findMany({
    where: {
      status: 'ACTIVE',
      ...(role ? { roles: { some: { role: { name: role } } } } : {}),
    },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}
