import type { Queue } from 'bullmq';
import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction, type Tx } from '../../infrastructure/database/transaction.js';
import { roomNameForMeeting, type RoomControl } from '../../infrastructure/livekit/livekit.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../../shared/audit/audit-log.js';

/**
 * The safety net for meetings left LIVE (plan.md Phase 6): a meeting still live this long after
 * its scheduled end is ended automatically.
 *
 * No database polling (plan.md §3.3): when a meeting goes live, the API schedules a delayed
 * BullMQ job for its end time plus the grace period. An hourly sweep catches anything whose job
 * was lost (Redis restored from an old snapshot, a crash between commit and enqueue).
 */

export const MeetingJob = {
  /** Ends one meeting if it is still live past its end plus grace. Data: `{ meetingId }`. */
  AUTO_END: 'meetings.auto-end',
  /** Ends every overdue live meeting. Repeats hourly. */
  END_OVERDUE_SWEEP: 'meetings.end-overdue',
} as const;

export interface AutoEndJobData {
  meetingId: string;
}

export const SYSTEM_ACTOR = 'meeting-safety-job';

/** Schedules the auto-end check. Called after the transaction that made a meeting live. */
export interface MeetingScheduler {
  scheduleAutoEnd(meetingId: string, runAt: Date): Promise<void>;
}

export class BullMqMeetingScheduler implements MeetingScheduler {
  constructor(
    private readonly queue: Queue,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async scheduleAutoEnd(meetingId: string, runAt: Date): Promise<void> {
    await this.queue.add(MeetingJob.AUTO_END, { meetingId } satisfies AutoEndJobData, {
      delay: Math.max(0, runAt.getTime() - this.now().getTime()),
      // One job per meeting and end time: extending a class schedules a new one, and the old
      // one finds nothing to do.
      jobId: `meeting-auto-end-${meetingId}-${runAt.getTime().toString()}`,
      removeOnComplete: true,
      removeOnFail: 100,
    });
  }
}

export interface EndOverdueDeps {
  db: Database;
  logger: AppLogger;
  now: () => Date;
  graceMinutes: number;
  /** Closes the room of a class it ends (Phase 10). Absent when LiveKit isn't configured. */
  rooms?: Pick<RoomControl, 'close'>;
}

/**
 * Ends live meetings whose end time plus grace has passed. With `meetingId`, only that one.
 * Safe to run any number of times: each meeting is re-checked under a row lock.
 */
export async function endOverdueMeetings(
  deps: EndOverdueDeps,
  meetingId?: string,
): Promise<number> {
  const cutoff = new Date(deps.now().getTime() - deps.graceMinutes * 60_000);
  const due = await deps.db.meeting.findMany({
    where: { status: 'LIVE', endsAt: { lte: cutoff }, ...(meetingId ? { id: meetingId } : {}) },
    select: { id: true },
    take: 200,
  });

  let ended = 0;
  for (const { id } of due) {
    const changed = await withTransaction(deps, async (tx) => endIfOverdue(tx, id, deps, cutoff));
    if (changed) {
      ended++;
      await deps.rooms?.close(roomNameForMeeting(id)).catch((err: unknown) => {
        // The attendance clean-up job closes it on its next run.
        deps.logger.warn({ err, meetingId: id }, 'Could not close the LiveKit room');
      });
    }
  }
  if (ended > 0) {
    deps.logger.info({ ended }, 'Ended meetings left live past their end time');
  }
  return ended;
}

async function endIfOverdue(
  tx: Tx,
  meetingId: string,
  deps: EndOverdueDeps,
  cutoff: Date,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ status: string; ends_at: Date }[]>`
    SELECT status, ends_at FROM meetings WHERE id = ${meetingId}::uuid FOR NO KEY UPDATE`;
  const row = rows[0];
  if (row?.status !== 'LIVE' || row.ends_at > cutoff) return false;
  const now = deps.now();
  await tx.meeting.update({ where: { id: meetingId }, data: { status: 'ENDED', endedAt: now } });
  await writeAuditLog(tx, {
    actor: { system: SYSTEM_ACTOR },
    action: AuditAction.MEETING_ENDED,
    target: { type: AuditTarget.MEETING, id: meetingId },
    before: { status: 'LIVE' },
    after: { status: 'ENDED' },
    metadata: { automatic: true, graceMinutes: deps.graceMinutes },
  });
  return true;
}
