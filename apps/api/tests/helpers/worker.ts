import type { Database } from '../../src/infrastructure/database/prisma.js';
import type {
  PushMessage,
  PushProvider,
  PushResult,
} from '../../src/infrastructure/push/push-provider.js';
import {
  dispatchOutboxEvent,
  sweepOutbox,
  type OutboxDispatchDeps,
} from '../../src/modules/notifications/outbox-dispatcher.js';
import { Notifier, type PushQueue } from '../../src/modules/notifications/notifier.js';
import { sendPushDelivery } from '../../src/modules/notifications/push-sender.js';
import {
  reminderJobId,
  sendMeetingReminder,
  type PlannedReminder,
  type ReminderScheduler,
} from '../../src/modules/notifications/reminders.js';
import type { TestApi } from './api.js';
import { silentLogger } from './test-app.js';

/**
 * The worker's notification pipeline, run in-process against the real database, with
 * in-memory stand-ins for BullMQ (reminder jobs, the push queue) and FCM.
 */

export interface ReminderJob {
  meetingId: string;
  offsetMinutes: number;
  runAt: Date;
  startsAt: Date;
}

export class FakeReminderScheduler implements ReminderScheduler {
  readonly jobs = new Map<string, ReminderJob>();

  replace(meetingId: string, offsets: number[], planned: PlannedReminder[]): Promise<void> {
    for (const offset of new Set([...offsets, ...planned.map((p) => p.offsetMinutes)])) {
      this.jobs.delete(reminderJobId(meetingId, offset));
    }
    return this.ensure(meetingId, planned);
  }

  ensure(meetingId: string, planned: PlannedReminder[]): Promise<void> {
    for (const reminder of planned) {
      const id = reminderJobId(meetingId, reminder.offsetMinutes);
      if (!this.jobs.has(id)) this.jobs.set(id, { meetingId, ...reminder });
    }
    return Promise.resolve();
  }

  forMeeting(meetingId: string): ReminderJob[] {
    return [...this.jobs.values()]
      .filter((job) => job.meetingId === meetingId)
      .sort((a, b) => b.offsetMinutes - a.offsetMinutes);
  }
}

export class RecordingPushQueue implements PushQueue {
  queued: string[] = [];
  enqueue(deliveryIds: string[]): Promise<void> {
    this.queued.push(...deliveryIds);
    return Promise.resolve();
  }
}

export class FakePushProvider implements PushProvider {
  readonly name = 'fcm';
  sent: PushMessage[] = [];
  /** Answers for the next sends, in order; then success. */
  answers: PushResult[] = [];

  send(message: PushMessage): Promise<PushResult> {
    const answer = this.answers.shift();
    if (answer && !answer.ok) return Promise.resolve(answer);
    this.sent.push(message);
    return Promise.resolve({ ok: true, messageId: `projects/test/messages/${this.sent.length}` });
  }

  to(token: string): PushMessage[] {
    return this.sent.filter((message) => message.token === token);
  }
}

export class TestWorker {
  readonly reminders = new FakeReminderScheduler();
  readonly pushQueue = new RecordingPushQueue();
  readonly push = new FakePushProvider();
  readonly deps: OutboxDispatchDeps;
  private dispatched = 0;

  constructor(
    private readonly db: Database,
    private readonly api: TestApi,
  ) {
    this.deps = {
      db,
      logger: silentLogger,
      now: api.clock.now,
      notifier: new Notifier(this.pushQueue),
      scheduler: this.reminders,
    };
  }

  /** Dispatches every outbox event the API published since last time, then sends the pushes. */
  async drain(): Promise<void> {
    const events = this.api.published.slice(this.dispatched);
    this.dispatched = this.api.published.length;
    for (const eventId of events) {
      await dispatchOutboxEvent(this.deps, eventId);
    }
    await this.sendPushes();
  }

  async sendPushes(): Promise<void> {
    const queued = this.pushQueue.queued;
    this.pushQueue.queued = [];
    for (const deliveryId of queued) {
      await sendPushDelivery(
        { db: this.db, logger: silentLogger, push: this.push, now: this.api.clock.now },
        deliveryId,
      );
    }
  }

  /** Runs every reminder job due by the test clock (they stay queued, like a retried job). */
  async fireDueReminders(): Promise<number> {
    const now = this.api.clock.now().getTime();
    let created = 0;
    for (const [id, job] of [...this.reminders.jobs]) {
      if (job.runAt.getTime() > now) continue;
      this.reminders.jobs.delete(id);
      created += await this.fire(job);
    }
    await this.sendPushes();
    return created;
  }

  /** Runs one reminder job as BullMQ would, even if it is stale. */
  fire(job: ReminderJob): Promise<number> {
    return sendMeetingReminder(this.deps, {
      meetingId: job.meetingId,
      offsetMinutes: job.offsetMinutes,
      startsAt: job.startsAt.toISOString(),
    });
  }

  sweep() {
    return sweepOutbox({
      ...this.deps,
      publisher: {
        publish: (ids) => {
          this.api.published.push(...ids);
          return Promise.resolve();
        },
      },
      pushQueue: this.pushQueue,
    });
  }
}
