import { UnrecoverableError, type Job } from 'bullmq';
import { OutboxJob, type OutboxJobData } from '../infrastructure/outbox/outbox.js';
import {
  dispatchOutboxEvent,
  type OutboxDispatchDeps,
} from '../modules/notifications/outbox-dispatcher.js';
import {
  PushJob,
  sendPushDelivery,
  type PushJobData,
  type PushSenderDeps,
} from '../modules/notifications/push-sender.js';
import {
  ReminderJob,
  sendMeetingReminder,
  type ReminderJobData,
} from '../modules/notifications/reminders.js';

/** True when BullMQ will not retry this job again if it fails now. */
export function isFinalAttempt(job: Job): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

/** Processor for the `outbox` queue: one job per outbox event (job id = event id). */
export function createOutboxProcessor(deps: OutboxDispatchDeps) {
  return async (job: Job): Promise<void> => {
    if (job.name !== OutboxJob.DISPATCH) {
      throw new UnrecoverableError(`Unknown outbox job: ${job.name}`);
    }
    const { eventId } = job.data as OutboxJobData;
    await dispatchOutboxEvent(deps, eventId, { finalAttempt: isFinalAttempt(job) });
  };
}

/** Processor for the `notifications` queue: push sends and class reminders. */
export function createNotificationsProcessor(deps: {
  push: PushSenderDeps;
  reminders: OutboxDispatchDeps;
}) {
  return async (job: Job): Promise<void> => {
    switch (job.name) {
      case PushJob.SEND: {
        const { deliveryId } = job.data as PushJobData;
        await sendPushDelivery(deps.push, deliveryId, { finalAttempt: isFinalAttempt(job) });
        return;
      }
      case ReminderJob.SEND:
        await sendMeetingReminder(deps.reminders, job.data as ReminderJobData);
        return;
      default:
        throw new UnrecoverableError(`Unknown notifications job: ${job.name}`);
    }
  };
}
