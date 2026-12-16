/**
 * The attendance calculation (ATTENDANCE_SYSTEM §5, plan.md Phase 11 and A4). Pure: no database,
 * no clock, so every rule is unit-tested on its own.
 *
 *   1. The window W is the class's actual live time, start → end (A4's proposed denominator).
 *   2. Each interval is clipped to W; time outside the class doesn't count.
 *   3. Overlapping intervals are merged, so time on two devices (or a reconnect that overlaps
 *      the old connection) is never counted twice.
 *   4. A = the merged time, D = the length of W, P = A / D × 100.
 *   5. Present ⇔ P ≥ T. The comparison is exact (A × 100 ≥ T × D, in milliseconds), so a student
 *      exactly at the threshold is present and one a millisecond short is not; the stored
 *      percentage is rounded to 2 places for display only.
 *   6. While T is not set, or any of the student's intervals needs review, the result is PENDING
 *      (A4: never guess).
 *
 * Open intervals (no leave time) are not counted here: the caller closes them first, from
 * evidence, or leaves the record for review.
 */

export interface Interval {
  joinedAt: Date;
  /** Null while still connected. */
  leftAt: Date | null;
  needsReview: boolean;
}

export interface AttendanceWindow {
  startedAt: Date;
  endedAt: Date;
}

export type AttendanceOutcome = 'PRESENT' | 'ABSENT' | 'PENDING';

export interface AttendanceResult {
  attendedSeconds: number;
  meetingSeconds: number;
  /** 0–100, two decimal places. */
  percentage: number;
  thresholdPercent: number | null;
  result: AttendanceOutcome;
  needsReview: boolean;
}

/** Clips intervals to the window and merges overlaps. Returns [start, end] pairs in ms, sorted. */
export function mergedTime(intervals: readonly Interval[], window: AttendanceWindow): number[][] {
  const from = window.startedAt.getTime();
  const to = window.endedAt.getTime();
  const clipped = intervals
    .filter((interval) => interval.leftAt !== null)
    .map((interval) => [
      Math.max(interval.joinedAt.getTime(), from),
      Math.min((interval.leftAt as Date).getTime(), to),
    ])
    .filter(([start, end]) => (end as number) > (start as number))
    .sort((a, b) => (a[0] as number) - (b[0] as number));

  const merged: number[][] = [];
  for (const [start, end] of clipped as [number, number][]) {
    const last = merged[merged.length - 1];
    if (last && start <= (last[1] as number)) {
      last[1] = Math.max(last[1] as number, end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

export function calculateAttendance(
  intervals: readonly Interval[],
  window: AttendanceWindow,
  thresholdPercent: number | null,
): AttendanceResult {
  const meetingMs = Math.max(0, window.endedAt.getTime() - window.startedAt.getTime());
  const attendedMs = mergedTime(intervals, window).reduce(
    (sum, [start, end]) => sum + ((end as number) - (start as number)),
    0,
  );
  const needsReview = intervals.some((interval) => interval.needsReview);
  const percentage = meetingMs === 0 ? 0 : Math.round((attendedMs / meetingMs) * 10_000) / 100;

  let result: AttendanceOutcome;
  if (thresholdPercent === null || needsReview || meetingMs === 0) {
    result = 'PENDING';
  } else {
    result = attendedMs * 100 >= thresholdPercent * meetingMs ? 'PRESENT' : 'ABSENT';
  }

  return {
    attendedSeconds: Math.floor(attendedMs / 1000),
    meetingSeconds: Math.floor(meetingMs / 1000),
    percentage,
    thresholdPercent,
    result,
    needsReview,
  };
}
