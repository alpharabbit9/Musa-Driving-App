import type { Queue } from 'bullmq';
import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { readPlatformSettings, SETTING_LIMITS } from '../../shared/settings/platform-settings.js';
import { content } from './notification-content.js';
import { groupStudents, type Notifier } from './notifier.js';

/**
 * Class reminders (plan.md Phase 7, SCH-05).
 *
 * One delayed BullMQ job per class and reminder offset (job id `reminder-<meeting>-<minutes>`),
 * scheduled by the worker when a class is created, moved when it is rescheduled, and removed
 * when it is cancelled. Nothing polls the database for due reminders (plan.md §3.3).
 *
 * Two guards make duplicates impossible, whatever happens to the jobs:
 * - When a job fires it re-checks the class: still SCHEDULED, the same start time it was
 *   scheduled for, and the offset still in the settings. A stale job does nothing.
 * - Each notification's dedupe key is `meeting.reminder:<meeting>:<user>:<minutes>:<start>`,
 *   unique in the database, so the same reminder can't reach the same person twice.
 */

export const ReminderJob = { SEND: 'meeting.reminder' } as const;

export interface ReminderJobData {
  meetingId: string;
  offsetMinutes: number;
  /** The start time the reminder was scheduled for (ISO). */
  startsAt: string;
}

export interface PlannedReminder {
  offsetMinutes: number;
  runAt: Date;
  startsAt: Date;
}

export interface ReminderScheduler {
  /** Removes the class's reminders for these offsets, then schedules `planned`. */
  replace(meetingId: string, offsets: number[], planned: PlannedReminder[]): Promise<void>;
  /** Schedules `planned` unless a job with the same id is already waiting. */
  ensure(meetingId: string, planned: PlannedReminder[]): Promise<void>;
}

export function reminderJobId(meetingId: string, offsetMinutes: number): string {
  return `reminder-${meetingId}-${offsetMinutes.toString()}`;
}

export class BullMqReminderScheduler implements ReminderScheduler {
  constructor(
    private readonly queue: Queue,
    private readonly logger: AppLogger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async replace(meetingId: string, offsets: number[], planned: PlannedReminder[]): Promise<void> {
    for (const offset of new Set([...offsets, ...planned.map((p) => p.offsetMinutes)])) {
      try {
        await this.queue.remove(reminderJobId(meetingId, offset));
      } catch (err) {
        // A job that is running right now can't be removed; its own checks make it harmless.
        this.logger.warn({ err, meetingId, offset }, 'Could not remove a reminder job');
      }
    }
    await this.ensure(meetingId, planned);
  }

  async ensure(meetingId: string, planned: PlannedReminder[]): Promise<void> {
    if (planned.length === 0) return;
    const now = this.now().getTime();
    await this.queue.addBulk(
      planned.map((reminder) => ({
        name: ReminderJob.SEND,
        data: {
          meetingId,
          offsetMinutes: reminder.offsetMinutes,
          startsAt: reminder.startsAt.toISOString(),
        } satisfies ReminderJobData,
        opts: {
          jobId: reminderJobId(meetingId, reminder.offsetMinutes),
          delay: Math.max(0, reminder.runAt.getTime() - now),
          // Removed once done, so a rescheduled class can use the same id again.
          removeOnComplete: true,
          removeOnFail: { age: 7 * 24 * 3600 },
        },
      })),
    );
  }
}

/** The reminders still to come for a class starting at `startsAt`. */
export function planReminders(startsAt: Date, offsets: number[], now: Date): PlannedReminder[] {
  return offsets
    .map((offsetMinutes) => ({
      offsetMinutes,
      startsAt,
      runAt: new Date(startsAt.getTime() - offsetMinutes * 60_000),
    }))
    .filter((reminder) => reminder.runAt.getTime() > now.getTime());
}

export interface ReminderDeps {
  db: Database;
  logger: AppLogger;
  scheduler: ReminderScheduler;
  notifier: Notifier;
  now: () => Date;
}

/**
 * Brings a class's reminder jobs in line with the class and the settings: scheduled classes
 * get their future reminders, anything else gets none.
 */
export async function syncMeetingReminders(deps: ReminderDeps, meetingId: string): Promise<void> {
  const [meeting, settings] = await Promise.all([
    deps.db.meeting.findUnique({
      where: { id: meetingId },
      select: { status: true, startsAt: true },
    }),
    readPlatformSettings(deps.db),
  ]);
  const offsets = settings.values.reminderOffsetsMinutes;
  const planned =
    meeting?.status === 'SCHEDULED' ? planReminders(meeting.startsAt, offsets, deps.now()) : [];
  await deps.scheduler.replace(meetingId, offsets, planned);
}

/**
 * The safety net, run by the 15-minute sweep: makes sure every scheduled class starting soon
 * has its reminder jobs (they could be lost if Redis were restored from an old snapshot).
 * With `resync`, also moves existing jobs (after the reminder settings changed).
 */
export async function ensureUpcomingReminders(
  deps: ReminderDeps,
  options: { resync?: boolean } = {},
): Promise<number> {
  const now = deps.now();
  const { values } = await readPlatformSettings(deps.db);
  const offsets = values.reminderOffsetsMinutes;
  if (offsets.length === 0 && !options.resync) return 0;
  // The sweep looks at classes whose first reminder is due within the next hour or so; later
  // ones are covered by later sweeps (and normally by the job made with the class). A resync
  // after the settings changed moves every reminder that could exist.
  const reach = options.resync ? SETTING_LIMITS.maxReminderMinutes : Math.max(0, ...offsets);
  const horizon = new Date(now.getTime() + (reach + 60) * 60_000);
  const meetings = await deps.db.meeting.findMany({
    where: { status: 'SCHEDULED', startsAt: { gt: now, lte: horizon } },
    select: { id: true, startsAt: true },
    orderBy: { startsAt: 'asc' },
    take: 2000,
  });
  for (const meeting of meetings) {
    const planned = planReminders(meeting.startsAt, offsets, now);
    if (options.resync) {
      await deps.scheduler.replace(meeting.id, offsets, planned);
    } else {
      await deps.scheduler.ensure(meeting.id, planned);
    }
  }
  return meetings.length;
}

/**
 * Runs when a reminder job fires. Notifies the group's active students and the host, unless
 * the class changed since the job was scheduled.
 */
export async function sendMeetingReminder(
  deps: ReminderDeps,
  data: ReminderJobData,
): Promise<number> {
  const now = deps.now();
  const [meeting, settings] = await Promise.all([
    deps.db.meeting.findUnique({
      where: { id: data.meetingId },
      select: {
        id: true,
        title: true,
        status: true,
        startsAt: true,
        endsAt: true,
        hostId: true,
        groupId: true,
        group: { select: { name: true, status: true } },
        host: { select: { status: true } },
      },
    }),
    readPlatformSettings(deps.db),
  ]);
  if (
    meeting?.status !== 'SCHEDULED' ||
    meeting.group.status !== 'ACTIVE' ||
    meeting.startsAt.toISOString() !== data.startsAt ||
    meeting.startsAt.getTime() <= now.getTime() ||
    !settings.values.reminderOffsetsMinutes.includes(data.offsetMinutes)
  ) {
    deps.logger.info(
      { meetingId: data.meetingId, offsetMinutes: data.offsetMinutes },
      'Skipped a stale class reminder',
    );
    return 0;
  }

  const recipients = await groupStudents(deps.db, meeting.groupId);
  if (meeting.host.status === 'ACTIVE') recipients.push(meeting.hostId);
  const message = content.meetingReminder(
    {
      id: meeting.id,
      title: meeting.title,
      groupName: meeting.group.name,
      startsAt: meeting.startsAt,
      endsAt: meeting.endsAt,
    },
    now,
  );
  const startKey = meeting.startsAt.getTime().toString();
  const created = await withTransaction(deps, (tx, ctx) =>
    deps.notifier.notify(tx, ctx, {
      recipients,
      content: message,
      dedupeKey: (userId) =>
        `meeting.reminder:${meeting.id}:${userId}:${data.offsetMinutes.toString()}:${startKey}`,
    }),
  );
  deps.logger.info(
    { meetingId: meeting.id, offsetMinutes: data.offsetMinutes, created },
    'Sent class reminders',
  );
  return created;
}
