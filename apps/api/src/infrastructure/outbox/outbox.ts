import type { Queue } from 'bullmq';
import type { Prisma } from '../../generated/prisma/client.js';
import { findSecretKeys, toSafeJson } from '../../shared/security/safe-json.js';
import type { Tx, TransactionContext } from '../database/transaction.js';

/**
 * Transactional outbox (plan.md §3, BACKGROUND_JOBS §3).
 *
 * 1. `OutboxWriter.write(tx, ctx, event)` inserts an `outbox_events` row in the SAME
 *    transaction as the business change, so the event exists if and only if the change does.
 * 2. After commit, the writer hands the event id to an `OutboxPublisher` (fast path: a BullMQ
 *    job whose id is the event id, so a repeat enqueue is a no-op).
 * 3. If the fast path fails (Redis down, process killed), the worker's low-frequency sweep
 *    finds the PENDING row and enqueues it. Handlers must be idempotent: the dispatcher marks
 *    the row DISPATCHED in the same transaction as the work it caused
 *    (src/modules/notifications/outbox-dispatcher.ts).
 */

/** Event names. Add new ones as modules are built; never rename one. */
export const OutboxEventType = {
  REGISTRATION_SUBMITTED: 'registration.submitted',
  ACCOUNT_APPROVED: 'account.approved',
  ACCOUNT_REJECTED: 'account.rejected',
  ACCOUNT_SUSPENDED: 'account.suspended',
  ENROLLMENT_ADDED: 'enrollment.added',
  INSTRUCTOR_ASSIGNED: 'instructor.assigned',
  MEETING_CREATED: 'meeting.created',
  MEETING_UPDATED: 'meeting.updated',
  MEETING_CANCELLED: 'meeting.cancelled',
  ANNOUNCEMENT_CREATED: 'announcement.created',
  PLATFORM_SETTINGS_UPDATED: 'platform_settings.updated',
} as const;

export type OutboxEventType = (typeof OutboxEventType)[keyof typeof OutboxEventType];

export interface OutboxEventInput {
  type: OutboxEventType;
  aggregateType: string;
  aggregateId: string;
  /**
   * Minimal payload: IDs and non-sensitive fields only. Workers load anything else from the
   * database when they run. Secret-bearing keys are rejected.
   */
  payload: Record<string, unknown>;
  /** Earliest time a worker may process it. Defaults to now. */
  availableAt?: Date;
}

export const OutboxJob = { DISPATCH: 'outbox.dispatch' } as const;

export interface OutboxJobData {
  eventId: string;
}

/** Fast-path publisher, called after commit. */
export interface OutboxPublisher {
  publish(eventIds: string[]): Promise<void>;
}

export class OutboxPayloadError extends Error {
  constructor(paths: string[]) {
    super(`Outbox payloads must not contain secrets (found: ${paths.join(', ')})`);
    this.name = 'OutboxPayloadError';
  }
}

export class OutboxWriter {
  constructor(
    private readonly publisher: OutboxPublisher,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Inserts the event in `tx`; schedules the fast-path publish for after commit. */
  async write(tx: Tx, ctx: TransactionContext, event: OutboxEventInput): Promise<string> {
    const secretPaths = findSecretKeys(event.payload);
    if (secretPaths.length > 0) {
      // A programming error: fail the whole transaction rather than persist a secret.
      throw new OutboxPayloadError(secretPaths);
    }

    const row = await tx.outboxEvent.create({
      data: {
        type: event.type,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        payload: toSafeJson(event.payload) as Prisma.InputJsonValue,
        availableAt: event.availableAt ?? this.now(),
      },
      select: { id: true },
    });

    // Delayed events are left to the sweep, which enqueues them once they are due.
    if (!event.availableAt || event.availableAt.getTime() <= this.now().getTime()) {
      ctx.afterCommit(() => this.publisher.publish([row.id]));
    }
    return row.id;
  }
}

/** Enqueues one BullMQ job per event; the event id is the job id (deduplication). */
export class BullMqOutboxPublisher implements OutboxPublisher {
  constructor(private readonly queue: Queue<OutboxJobData>) {}

  async publish(eventIds: string[]): Promise<void> {
    if (eventIds.length === 0) return;
    await this.queue.addBulk(
      eventIds.map((eventId) => ({
        name: OutboxJob.DISPATCH,
        data: { eventId },
        opts: { jobId: eventId },
      })),
    );
  }
}
