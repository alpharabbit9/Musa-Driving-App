/**
 * Wall-clock time in a named time zone (plan.md A5, §2.5): the API stores UTC instants, but
 * people schedule classes in London time, including across the GMT ↔ BST changes.
 *
 * Uses the runtime's IANA database (Intl), so no extra dependency. A "local" value is the
 * string `YYYY-MM-DDTHH:mm` with no offset: the time on a clock in that zone.
 */

export const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** The local time does not exist in the zone: it falls in the spring-forward gap. */
export class NonexistentLocalTimeError extends Error {
  constructor(local: string, timeZone: string) {
    super(`${local} does not exist in ${timeZone} (the clocks go forward then)`);
    this.name = 'NonexistentLocalTimeError';
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function partsIn(instant: Date, timeZone: string): Parts {
  const values: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return {
    year: values['year'] ?? 0,
    month: values['month'] ?? 0,
    day: values['day'] ?? 0,
    hour: values['hour'] ?? 0,
    minute: values['minute'] ?? 0,
    second: values['second'] ?? 0,
  };
}

/** Offset of the zone from UTC at `instant`, in milliseconds (BST: +3,600,000). */
export function zoneOffsetMs(instant: Date, timeZone: string): number {
  const p = partsIn(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const whole = Math.floor(instant.getTime() / 1000) * 1000;
  return asUtc - whole;
}

/** `instant` as `YYYY-MM-DDTHH:mm` on a clock in `timeZone`. */
export function toLocalDateTime(instant: Date, timeZone: string): string {
  const p = partsIn(instant, timeZone);
  const two = (n: number) => n.toString().padStart(2, '0');
  return `${p.year.toString().padStart(4, '0')}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}`;
}

/**
 * The UTC instant for a wall-clock time in `timeZone`.
 *
 * - In the spring-forward gap (01:30 on the last Sunday of March in London) the time never
 *   happens: throws `NonexistentLocalTimeError`, so the caller can ask for another time.
 * - In the autumn overlap (01:30 on the last Sunday of October happens twice) the earlier
 *   instant, still on summer time, is used.
 */
export function fromLocalDateTime(local: string, timeZone: string): Date {
  const match = LOCAL_DATE_TIME.exec(local);
  if (!match) throw new RangeError(`Expected YYYY-MM-DDTHH:mm, got "${local}"`);
  const [, y, mo, d, h, mi] = match.map(Number) as [number, number, number, number, number, number];
  const naive = Date.UTC(y, mo - 1, d, h, mi);

  // The offset can only be one of the offsets in force a day either side of the naive time.
  const offsets = new Set([
    zoneOffsetMs(new Date(naive - 86_400_000), timeZone),
    zoneOffsetMs(new Date(naive), timeZone),
    zoneOffsetMs(new Date(naive + 86_400_000), timeZone),
  ]);
  const candidates = [...offsets]
    .map((offset) => new Date(naive - offset))
    .filter((instant) => toLocalDateTime(instant, timeZone) === local)
    .sort((a, b) => a.getTime() - b.getTime());

  const first = candidates[0];
  if (!first) throw new NonexistentLocalTimeError(local, timeZone);
  return first;
}
