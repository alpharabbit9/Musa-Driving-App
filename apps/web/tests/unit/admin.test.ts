import { describe, expect, it } from 'vitest';
import { attended, deviceLabel, duration, percent, reminder } from '@/admin/labels';
import {
  addDays,
  instantInClass,
  londonDate,
  londonInstant,
  londonTime,
  monday,
  when,
  zoneAt,
} from '@/admin/uk-time';

describe('UK time in the admin forms', () => {
  it('reads a UK clock in winter and summer', () => {
    expect(londonInstant('2026-12-08', '18:30').toISOString()).toBe('2026-12-08T18:30:00.000Z');
    expect(londonInstant('2027-07-06', '18:30').toISOString()).toBe('2027-07-06T17:30:00.000Z');
  });

  it('is right on the days the clocks change', () => {
    expect(londonInstant('2027-03-28', '00:30').toISOString()).toBe('2027-03-28T00:30:00.000Z');
    expect(londonInstant('2027-03-28', '02:30').toISOString()).toBe('2027-03-28T01:30:00.000Z');
    expect(londonInstant('2027-10-31', '00:30').toISOString()).toBe('2027-10-30T23:30:00.000Z');
    expect(londonInstant('2027-10-31', '02:30').toISOString()).toBe('2027-10-31T02:30:00.000Z');
  });

  it('goes there and back for every hour of a year', () => {
    for (let at = Date.UTC(2027, 0, 1); at < Date.UTC(2028, 0, 1); at += 3_600_000) {
      const instant = new Date(at);
      const back = londonInstant(londonDate(instant), londonTime(instant));
      // The repeated hour in October has two right answers.
      expect([0, 3_600_000]).toContain(Math.abs(back.getTime() - at));
      expect(londonTime(back)).toBe(londonTime(instant));
    }
  });

  it('shows dates as the UK sees them', () => {
    expect(londonDate(new Date('2027-07-06T23:30:00Z'))).toBe('2027-07-07');
    expect(zoneAt(new Date('2027-07-06T12:00:00Z'))).toMatch(/BST|GMT\+1/);
    const now = new Date('2026-12-08T10:00:00Z');
    expect(when('2026-12-09T18:30:00Z', now)).toBe('Wed 9 Dec, 18:30');
    expect(when('2027-01-09T18:30:00Z', now)).toContain('2027');
  });

  it('counts days and weeks across a clock change', () => {
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(monday('2026-12-13')).toBe('2026-12-07');
    expect(monday('2026-12-07')).toBe('2026-12-07');
  });

  it('puts a time after midnight on the next day of a late class', () => {
    const start = new Date('2026-12-08T23:00:00Z');
    expect(instantInClass('23:15', start).toISOString()).toBe('2026-12-08T23:15:00.000Z');
    expect(instantInClass('00:20', start).toISOString()).toBe('2026-12-09T00:20:00.000Z');
  });
});

describe('words in the admin pages', () => {
  it('lengths and reminders', () => {
    expect(duration(60)).toBe('1 hour');
    expect(duration(90)).toBe('1 hour 30 min');
    expect(reminder(1440)).toBe('1 day');
    expect(reminder(120)).toBe('2 hours');
    expect(reminder(15)).toBe('15 minutes');
  });

  it('attendance never rounds up', () => {
    expect(percent(79.99)).toBe('79%');
    expect(attended(1800, 3600)).toBe('30 of 60 min');
  });

  it('devices', () => {
    const device = { appVersion: null, lastSeenAt: '', id: '' };
    const label = (rest: object) =>
      deviceLabel({ ...device, ...rest } as Parameters<typeof deviceLabel>[0]);
    expect(label({ platform: 'ANDROID', model: 'Pixel 8', osVersion: '16' })).toBe(
      'Pixel 8 · Android 16',
    );
    expect(label({ platform: 'WEB', model: 'Chrome', osVersion: 'Windows' })).toBe(
      'Chrome · Windows',
    );
    expect(label({ platform: 'WEB', model: null, osVersion: null })).toBe('Browser');
    expect(deviceLabel(null)).toBe('Unknown device');
  });
});
