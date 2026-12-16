import { describe, expect, it } from 'vitest';
import {
  calculateAttendance,
  mergedTime,
  type Interval,
} from '../../src/modules/attendance/attendance-calculator.js';
import {
  identityForUser,
  roomNameForMeeting,
  userIdFromIdentity,
} from '../../src/infrastructure/livekit/livekit.js';

/** ATTENDANCE_SYSTEM §5 and §9: the calculation on its own. A 60-minute class from 10:00. */

const START = new Date('2026-12-15T10:00:00.000Z');
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000);
const window = { startedAt: at(0), endedAt: at(60) };
const was = (from: number, to: number | null, needsReview = false): Interval => ({
  joinedAt: at(from),
  leftAt: to === null ? null : at(to),
  needsReview,
});

describe('attendance calculation', () => {
  it('counts a normal join and leave', () => {
    const result = calculateAttendance([was(0, 60)], window, 75);
    expect(result).toMatchObject({
      attendedSeconds: 3600,
      meetingSeconds: 3600,
      percentage: 100,
      result: 'PRESENT',
      needsReview: false,
    });
  });

  it('counts a late join from when they joined', () => {
    expect(calculateAttendance([was(20, 60)], window, 75)).toMatchObject({
      attendedSeconds: 2400,
      percentage: 66.67,
      result: 'ABSENT',
    });
  });

  it('stops counting at an early leave', () => {
    expect(calculateAttendance([was(0, 45)], window, 75)).toMatchObject({
      attendedSeconds: 2700,
      percentage: 75,
      result: 'PRESENT',
    });
  });

  it('adds up several reconnects and leaves out the gaps', () => {
    const result = calculateAttendance([was(0, 10), was(12, 30), was(31, 60)], window, 90);
    expect(result.attendedSeconds).toBe(57 * 60);
    expect(result.percentage).toBe(95);
    expect(result.result).toBe('PRESENT');
  });

  it('never counts overlapping time twice (two devices, overlapping reconnects)', () => {
    const result = calculateAttendance([was(0, 40), was(30, 50), was(35, 45)], window, 80);
    expect(result.attendedSeconds).toBe(50 * 60);
    expect(mergedTime([was(0, 40), was(30, 50)], window)).toEqual([
      [at(0).getTime(), at(50).getTime()],
    ]);
  });

  it('ignores time outside the class (joined before it started, stayed after it ended)', () => {
    expect(calculateAttendance([was(-15, 75)], window, 100)).toMatchObject({
      attendedSeconds: 3600,
      percentage: 100,
      result: 'PRESENT',
    });
    expect(calculateAttendance([was(-30, -5), was(65, 80)], window, 1).attendedSeconds).toBe(0);
  });

  it('is present exactly at the threshold and absent just below it', () => {
    // 45 of 60 minutes is exactly 75 %.
    expect(calculateAttendance([was(0, 45)], window, 75).result).toBe('PRESENT');
    // One second short: rounds to 74.99 % for display, and is judged on the exact time.
    const short: Interval = {
      joinedAt: at(0),
      leftAt: new Date(at(45).getTime() - 1000),
      needsReview: false,
    };
    const result = calculateAttendance([short], window, 75);
    expect(result.result).toBe('ABSENT');
    expect(result.percentage).toBe(74.97);
    // A millisecond short is still short, even though it displays as 75 %.
    const hair: Interval = {
      joinedAt: at(0),
      leftAt: new Date(at(45).getTime() - 1),
      needsReview: false,
    };
    expect(calculateAttendance([hair], window, 75)).toMatchObject({
      percentage: 75,
      result: 'ABSENT',
    });
  });

  it('stays pending until the minimum percentage is set', () => {
    expect(calculateAttendance([was(0, 60)], window, null)).toMatchObject({
      percentage: 100,
      thresholdPercent: null,
      result: 'PENDING',
    });
  });

  it('stays pending while any interval needs review, and counts only known time', () => {
    const result = calculateAttendance([was(0, 30), was(40, 40, true)], window, 50);
    expect(result).toMatchObject({ attendedSeconds: 1800, result: 'PENDING', needsReview: true });
  });

  it('does not count an interval with no leave time', () => {
    expect(calculateAttendance([was(0, null)], window, 50).attendedSeconds).toBe(0);
  });

  it('records 0 % for someone who never joined', () => {
    expect(calculateAttendance([], window, 75)).toMatchObject({
      attendedSeconds: 0,
      percentage: 0,
      result: 'ABSENT',
    });
  });

  it('uses the actual (shortened) length of the class as the denominator', () => {
    const shortened = { startedAt: at(0), endedAt: at(30) };
    expect(calculateAttendance([was(0, 30)], shortened, 100)).toMatchObject({
      meetingSeconds: 1800,
      percentage: 100,
      result: 'PRESENT',
    });
  });
});

describe('LiveKit rooms and identities', () => {
  const id = '01936b2e-0000-7000-8000-000000000001';

  it('derives the room name from the class id', () => {
    expect(roomNameForMeeting(id)).toBe(`meeting-${id}`);
  });

  it('reads the account id back from an identity, and nothing else', () => {
    expect(userIdFromIdentity(identityForUser(id))).toBe(id);
    expect(userIdFromIdentity(`user:${id.toUpperCase()}`)).toBe(id);
    expect(userIdFromIdentity('user:abc')).toBeNull();
    expect(userIdFromIdentity(`admin:${id}`)).toBeNull();
    expect(userIdFromIdentity('')).toBeNull();
    expect(userIdFromIdentity(undefined)).toBeNull();
  });
});
