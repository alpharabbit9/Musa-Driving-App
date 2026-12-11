import type { Database } from '../../infrastructure/database/prisma.js';
import {
  withTransaction,
  type TransactionContext,
  type Tx,
} from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { OutboxEventType, type OutboxPublisher } from '../../infrastructure/outbox/outbox.js';
import { content, type MeetingFacts, type NotificationContent } from './notification-content.js';
import { activeUsers, groupInstructors, groupStudents } from './notifier.js';
import { ensureUpcomingReminders, syncMeetingReminders, type ReminderDeps } from './reminders.js';
import type { PushQueue } from './notifier.js';

/**
 * Handles outbox events in the worker (plan.md §3, Phase 7).
 *
 * Each event is processed in one transaction that also marks it DISPATCHED, under a row lock,
 * so a retried or duplicated job finds it done and does nothing. Side effects outside the
 * database (queueing pushes, moving reminder jobs) run after commit and are themselves
 * idempotent; the 15-minute sweep repairs any that fail.
 */

export interface OutboxDispatchDeps extends ReminderDeps {
  db: Database;
  logger: AppLogger;
}

interface OutboxRow {
  id: string;
  type: string;
  aggregateId: string;
  payload: unknown;
}

type Handler = (
  deps: OutboxDispatchDeps,
  tx: Tx,
  ctx: TransactionContext,
  event: OutboxRow,
) => Promise<void>;

export type DispatchOutcome = 'DISPATCHED' | 'ALREADY_DONE' | 'NOT_FOUND';

export async function dispatchOutboxEvent(
  deps: OutboxDispatchDeps,
  eventId: string,
  options: { finalAttempt: boolean } = { finalAttempt: true },
): Promise<DispatchOutcome> {
  try {
    return await withTransaction(deps, async (tx, ctx) => {
      const rows = await tx.$queryRaw<{ status: string }[]>`
        SELECT status FROM outbox_events WHERE id = ${eventId}::uuid FOR UPDATE`;
      const status = rows[0]?.status;
      if (!status) return 'NOT_FOUND';
      if (status !== 'PENDING') return 'ALREADY_DONE';

      const event = await tx.outboxEvent.findUniqueOrThrow({
        where: { id: eventId },
        select: { id: true, type: true, aggregateId: true, payload: true },
      });
      const handler = HANDLERS[event.type];
      if (handler) await handler(deps, tx, ctx, event);

      await tx.outboxEvent.update({
        where: { id: eventId },
        data: {
          status: 'DISPATCHED',
          dispatchedAt: deps.now(),
          attempts: { increment: 1 },
          lastError: null,
        },
      });
      return 'DISPATCHED';
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await deps.db.outboxEvent
      .updateMany({
        where: { id: eventId, status: 'PENDING' },
        data: {
          attempts: { increment: 1 },
          lastError: message.slice(0, 1000),
          ...(options.finalAttempt ? { status: 'FAILED' } : {}),
        },
      })
      .catch((updateErr: unknown) => {
        deps.logger.error({ err: updateErr, eventId }, 'Could not record an outbox failure');
      });
    throw err;
  }
}

// Handlers ------------------------------------------------------------------------------------

function payloadOf(event: OutboxRow): Record<string, unknown> {
  return event.payload && typeof event.payload === 'object'
    ? (event.payload as Record<string, unknown>)
    : {};
}

function str(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

/** One notification per person per event: the event id makes the key unique. */
function perEvent(event: OutboxRow) {
  return (userId: string) => `${event.type}:${event.id}:${userId}`;
}

function accountNotice(make: () => NotificationContent): Handler {
  return async (deps, tx, ctx, event) => {
    const userId = str(payloadOf(event), 'userId') ?? event.aggregateId;
    await deps.notifier.notify(tx, ctx, {
      recipients: [userId],
      content: make(),
      dedupeKey: perEvent(event),
    });
  };
}

async function loadMeeting(tx: Tx, meetingId: string) {
  return tx.meeting.findUnique({
    where: { id: meetingId },
    select: {
      id: true,
      title: true,
      type: true,
      status: true,
      startsAt: true,
      endsAt: true,
      hostId: true,
      groupId: true,
      group: { select: { name: true, status: true } },
      host: { select: { status: true } },
    },
  });
}

type MeetingRow = NonNullable<Awaited<ReturnType<typeof loadMeeting>>>;

function facts(meeting: MeetingRow): MeetingFacts {
  return {
    id: meeting.id,
    title: meeting.title,
    groupName: meeting.group.name,
    startsAt: meeting.startsAt,
    endsAt: meeting.endsAt,
  };
}

/** A class that is already over isn't worth a notification (a late event, a long outage). */
function isOver(deps: OutboxDispatchDeps, meeting: MeetingRow): boolean {
  return meeting.endsAt.getTime() <= deps.now().getTime();
}

/** The group's active students and the host, without the person who made the change. */
async function meetingAudience(
  tx: Tx,
  meeting: MeetingRow,
  actorId: string | null,
): Promise<string[]> {
  const recipients = new Set(await groupStudents(tx, meeting.groupId));
  if (meeting.host.status === 'ACTIVE') recipients.add(meeting.hostId);
  if (actorId) recipients.delete(actorId);
  return [...recipients];
}

const syncRemindersAfterCommit = (
  deps: OutboxDispatchDeps,
  ctx: TransactionContext,
  meetingId: string,
) => {
  ctx.afterCommit(() => syncMeetingReminders(deps, meetingId));
};

const HANDLERS: Record<string, Handler> = {
  [OutboxEventType.ACCOUNT_APPROVED]: accountNotice(() => content.accountApproved()),
  [OutboxEventType.ACCOUNT_REJECTED]: accountNotice(() => content.accountRejected()),
  [OutboxEventType.ACCOUNT_SUSPENDED]: accountNotice(() => content.accountSuspended()),

  [OutboxEventType.REGISTRATION_SUBMITTED]: async (deps, tx, ctx, event) => {
    await deps.notifier.notify(tx, ctx, {
      recipients: await activeUsers(tx, 'ADMIN'),
      content: content.registrationSubmitted(),
      dedupeKey: perEvent(event),
    });
  },

  [OutboxEventType.MEETING_CREATED]: async (deps, tx, ctx, event) => {
    const payload = payloadOf(event);
    const meeting = await loadMeeting(tx, str(payload, 'meetingId') ?? event.aggregateId);
    if (meeting?.group.status !== 'ACTIVE' || isOver(deps, meeting)) return;
    let message: NotificationContent | null = null;
    if (meeting.type === 'INSTANT' && meeting.status === 'LIVE') {
      message = content.meetingStarted(facts(meeting));
    } else if (meeting.status === 'SCHEDULED') {
      message = content.meetingScheduled(facts(meeting));
      syncRemindersAfterCommit(deps, ctx, meeting.id);
    }
    if (!message) return;
    await deps.notifier.notify(tx, ctx, {
      recipients: await meetingAudience(tx, meeting, str(payload, 'actorId')),
      content: message,
      dedupeKey: perEvent(event),
    });
  },

  [OutboxEventType.MEETING_UPDATED]: async (deps, tx, ctx, event) => {
    const payload = payloadOf(event);
    if (payload['rescheduled'] !== true) return;
    const meeting = await loadMeeting(tx, str(payload, 'meetingId') ?? event.aggregateId);
    if (!meeting) return;
    syncRemindersAfterCommit(deps, ctx, meeting.id);
    // A live class that runs longer isn't news; a scheduled class at a new time is.
    if (
      meeting.status !== 'SCHEDULED' ||
      meeting.group.status !== 'ACTIVE' ||
      isOver(deps, meeting)
    ) {
      return;
    }
    await deps.notifier.notify(tx, ctx, {
      recipients: await meetingAudience(tx, meeting, str(payload, 'actorId')),
      content: content.meetingRescheduled(facts(meeting)),
      dedupeKey: perEvent(event),
    });
  },

  [OutboxEventType.MEETING_CANCELLED]: async (deps, tx, ctx, event) => {
    const payload = payloadOf(event);
    const meeting = await loadMeeting(tx, str(payload, 'meetingId') ?? event.aggregateId);
    if (!meeting) return;
    syncRemindersAfterCommit(deps, ctx, meeting.id);
    if (meeting.group.status !== 'ACTIVE' || isOver(deps, meeting)) return;
    await deps.notifier.notify(tx, ctx, {
      recipients: await meetingAudience(tx, meeting, str(payload, 'actorId')),
      content: content.meetingCancelled(facts(meeting)),
      dedupeKey: perEvent(event),
    });
  },

  [OutboxEventType.ANNOUNCEMENT_CREATED]: async (deps, tx, ctx, event) => {
    const announcementId = str(payloadOf(event), 'announcementId') ?? event.aggregateId;
    const announcement = await tx.announcement.findUnique({
      where: { id: announcementId },
      select: { id: true, title: true, body: true, audience: true, groupId: true },
    });
    if (!announcement) return;
    let recipients: string[];
    switch (announcement.audience) {
      case 'EVERYONE':
        recipients = await activeUsers(tx);
        break;
      case 'STUDENTS':
        recipients = await activeUsers(tx, 'STUDENT');
        break;
      case 'INSTRUCTORS':
        recipients = await activeUsers(tx, 'INSTRUCTOR');
        break;
      case 'GROUP':
        recipients = announcement.groupId
          ? [
              ...(await groupStudents(tx, announcement.groupId)),
              ...(await groupInstructors(tx, announcement.groupId)),
            ]
          : [];
        break;
    }
    await deps.notifier.notify(tx, ctx, {
      recipients,
      content: content.announcement(announcement),
      dedupeKey: (userId) => `announcement:${announcement.id}:${userId}`,
      announcementId: announcement.id,
    });
    const recipientCount = await tx.notification.count({
      where: { announcementId: announcement.id },
    });
    await tx.announcement.update({
      where: { id: announcement.id },
      data: { dispatchedAt: deps.now(), recipientCount },
    });
  },

  [OutboxEventType.PLATFORM_SETTINGS_UPDATED]: (deps, _tx, ctx, event) => {
    const keys = payloadOf(event)['keys'];
    if (Array.isArray(keys) && keys.includes('reminderOffsetsMinutes')) {
      ctx.afterCommit(() => ensureUpcomingReminders(deps, { resync: true }));
    }
    return Promise.resolve();
  },
};

// The sweep -----------------------------------------------------------------------------------

export interface SweepDeps extends ReminderDeps {
  publisher: OutboxPublisher;
  pushQueue: PushQueue;
}

export interface SweepResult {
  outboxEvents: number;
  pushDeliveries: number;
  meetingsChecked: number;
}

/**
 * Every 15 minutes (plan.md §3.3): queues outbox events whose fast path was lost, pushes left
 * PENDING, and reminder jobs that should exist. Three small indexed queries; when there is
 * nothing to do, nothing else touches the database.
 */
export async function sweepOutbox(deps: SweepDeps): Promise<SweepResult> {
  const now = deps.now();
  const events = await deps.db.outboxEvent.findMany({
    where: { status: 'PENDING', availableAt: { lte: now } },
    select: { id: true },
    orderBy: { availableAt: 'asc' },
    take: 500,
  });
  await deps.publisher.publish(events.map((event) => event.id));

  // Older than a few minutes: anything newer is probably still on its way.
  const deliveries = await deps.db.notificationDelivery.findMany({
    where: { status: 'PENDING', createdAt: { lte: new Date(now.getTime() - 5 * 60_000) } },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: 500,
  });
  await deps.pushQueue.enqueue(deliveries.map((delivery) => delivery.id));

  const meetingsChecked = await ensureUpcomingReminders(deps);
  if (events.length > 0 || deliveries.length > 0) {
    deps.logger.info(
      { outboxEvents: events.length, pushDeliveries: deliveries.length },
      'Outbox sweep re-queued work',
    );
  }
  return { outboxEvents: events.length, pushDeliveries: deliveries.length, meetingsChecked };
}
