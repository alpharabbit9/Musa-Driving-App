import type { Queue } from 'bullmq';
import type { Database } from '../../infrastructure/database/prisma.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import type { PushProvider } from '../../infrastructure/push/push-provider.js';
import type { PushQueue } from './notifier.js';

/** Sends one push delivery (plan.md Phase 7). Runs in the worker's notifications queue. */

export const PushJob = { SEND: 'push.send' } as const;

export interface PushJobData {
  deliveryId: string;
}

export function pushJobId(deliveryId: string): string {
  return `push-${deliveryId}`;
}

export class BullMqPushQueue implements PushQueue {
  constructor(private readonly queue: Queue) {}

  async enqueue(deliveryIds: string[]): Promise<void> {
    if (deliveryIds.length === 0) return;
    await this.queue.addBulk(
      deliveryIds.map((deliveryId) => ({
        name: PushJob.SEND,
        data: { deliveryId } satisfies PushJobData,
        opts: { jobId: pushJobId(deliveryId) },
      })),
    );
  }
}

/** Thrown for a failure worth retrying, so BullMQ backs off and tries again. */
export class RetryablePushError extends Error {
  constructor(code: string) {
    super(`Push failed, will retry: ${code}`);
    this.name = 'RetryablePushError';
  }
}

export interface PushSenderDeps {
  db: Database;
  logger: AppLogger;
  push: PushProvider;
  now: () => Date;
}

export type PushOutcome = 'SENT' | 'FAILED' | 'SKIPPED' | 'ALREADY_DONE';

/**
 * Idempotent: a delivery that is no longer PENDING is left alone. A dead token is marked
 * invalid so nothing is sent to it again. On the last attempt a retryable failure is recorded
 * as FAILED instead of thrown.
 */
export async function sendPushDelivery(
  deps: PushSenderDeps,
  deliveryId: string,
  options: { finalAttempt: boolean } = { finalAttempt: true },
): Promise<PushOutcome> {
  const delivery = await deps.db.notificationDelivery.findUnique({
    where: { id: deliveryId },
    select: {
      status: true,
      attempt: true,
      pushToken: { select: { id: true, token: true, invalidatedAt: true } },
      notification: {
        select: { id: true, type: true, title: true, body: true, data: true, userId: true },
      },
    },
  });
  if (delivery?.status !== 'PENDING') return 'ALREADY_DONE';

  const token = delivery.pushToken;
  if (!token || token.invalidatedAt) {
    await finish(deps, deliveryId, { status: 'SKIPPED', errorCode: 'TOKEN_INVALID' });
    return 'SKIPPED';
  }

  const { notification } = delivery;
  const data = toStringRecord(notification.data);
  const result = await deps.push.send({
    token: token.token,
    title: notification.title,
    body: notification.body,
    data: { ...data, type: notification.type, notificationId: notification.id },
    ...(data['meetingId']
      ? { collapseKey: `${notification.type}-${data['meetingId']}`.slice(0, 100) }
      : {}),
  });
  const attempt = delivery.attempt + 1;

  if (result.ok) {
    await finish(deps, deliveryId, {
      status: 'SENT',
      attempt,
      providerMessageId: result.messageId.slice(0, 200),
      sentAt: deps.now(),
      errorCode: null,
    });
    return 'SENT';
  }

  if (result.invalidToken) {
    await deps.db.$transaction([
      deps.db.notificationDelivery.update({
        where: { id: deliveryId },
        data: { status: 'FAILED', attempt, errorCode: result.error },
      }),
      deps.db.pushToken.updateMany({
        where: { id: token.id, invalidatedAt: null },
        data: { invalidatedAt: deps.now() },
      }),
    ]);
    deps.logger.info({ deliveryId, error: result.error }, 'Push token is no longer valid');
    return 'FAILED';
  }

  if (result.retryable && !options.finalAttempt) {
    await deps.db.notificationDelivery.update({
      where: { id: deliveryId },
      data: { attempt, errorCode: result.error },
    });
    throw new RetryablePushError(result.error);
  }

  const status = result.error === 'PUSH_NOT_CONFIGURED' ? 'SKIPPED' : 'FAILED';
  await finish(deps, deliveryId, { status, attempt, errorCode: result.error });
  if (status === 'FAILED') {
    deps.logger.warn({ deliveryId, error: result.error }, 'Push could not be delivered');
  }
  return status;
}

async function finish(
  deps: PushSenderDeps,
  deliveryId: string,
  data: {
    status: 'SENT' | 'FAILED' | 'SKIPPED';
    attempt?: number;
    errorCode?: string | null;
    providerMessageId?: string;
    sentAt?: Date;
  },
): Promise<void> {
  // Only a PENDING row changes, so two runs racing can't overwrite a final state.
  await deps.db.notificationDelivery.updateMany({
    where: { id: deliveryId, status: 'PENDING' },
    data,
  });
}

function toStringRecord(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === 'string') out[key] = item;
    }
  }
  return out;
}
