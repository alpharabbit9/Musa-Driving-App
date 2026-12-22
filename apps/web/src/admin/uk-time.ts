/** Dates for the admin pages: always UK time, wherever the browser is (plan.md §2.5). */
const zone = { timeZone: 'Europe/London' } as const;

const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { ...zone, ...options });

const shortDay = format({ weekday: 'short', day: 'numeric', month: 'short' });
const fullDate = format({ day: 'numeric', month: 'short', year: 'numeric' });
const longDay = format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const clock = format({ hour: '2-digit', minute: '2-digit' });
const zoneName = format({ timeZoneName: 'short' });
const parts = format({
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const part = (of: Intl.DateTimeFormat, at: Date, type: Intl.DateTimeFormatPartTypes) =>
  of.formatToParts(at).find((each) => each.type === type)?.value ?? '';

export const time = (at: string) => clock.format(new Date(at));

/** `8 Dec 2026` */
export const date = (at: string) => fullDate.format(new Date(at));

/** `Tuesday 8 December 2026` */
export const longDate = (at: string) => longDay.format(new Date(at)).replace(',', '');

/** `Tue 8 Dec` */
export const day = (at: string) => shortDay.format(new Date(at)).replace(',', '');

/** `Tue 8 Dec, 18:30`, with the year when it isn't this year. */
export function when(at: string, now = new Date()): string {
  const sameYear = londonDate(new Date(at)).slice(0, 4) === londonDate(now).slice(0, 4);
  return `${sameYear ? day(at) : date(at)}, ${time(at)}`;
}

/** `18:00–19:30` */
export const timeRange = (from: string, to: string) => `${time(from)}–${time(to)}`;

/** GMT or BST on that day. */
export const zoneAt = (at: Date) => part(zoneName, at, 'timeZoneName');

/** `2026-12-08`: the date in the UK at that moment, as date fields use it. */
export function londonDate(at: Date): string {
  return ['year', 'month', 'day']
    .map((type) => part(parts, at, type as Intl.DateTimeFormatPartTypes))
    .join('-');
}

/** `18:30` in the UK at that moment, as time fields use it. */
export const londonTime = (at: Date) => `${part(parts, at, 'hour')}:${part(parts, at, 'minute')}`;

/** The moment a UK clock shows this date and time, in winter or summer. */
export function londonInstant(onDate: string, atTime: string): Date {
  const asUtc = Date.parse(`${onDate}T${atTime}:00Z`);
  const shown = (at: number) => {
    const instant = new Date(at);
    return Date.parse(`${londonDate(instant)}T${londonTime(instant)}:00Z`);
  };
  const guess = asUtc - (shown(asUtc) - asUtc);
  // Near a clock change the first guess can use the wrong offset; the second doesn't.
  return new Date(guess - (shown(guess) - asUtc));
}

/** Whole calendar days later, whatever the clocks do. */
export function addDays(onDate: string, days: number): string {
  const at = new Date(`${onDate}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** The Monday of that date's week. */
export function monday(onDate: string): string {
  const weekday = new Date(`${onDate}T12:00:00Z`).getUTCDay();
  return addDays(onDate, -((weekday + 6) % 7));
}

/**
 * A clock time on the evening of a class: the class's own day, or the next one for a time more
 * than 12 hours before it started (a class that ran past midnight).
 */
export function instantInClass(atTime: string, classStart: Date): Date {
  const startDay = londonDate(classStart);
  const sameDay = londonInstant(startDay, atTime);
  return classStart.getTime() - sameDay.getTime() > 12 * 3_600_000
    ? londonInstant(addDays(startDay, 1), atTime)
    : sameDay;
}
