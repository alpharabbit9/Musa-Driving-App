/** Class times are always UK time, wherever the browser is (plan.md §2.5). */
const zone = { timeZone: 'Europe/London' } as const;

const day = new Intl.DateTimeFormat('en-GB', {
  ...zone,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const clock = new Intl.DateTimeFormat('en-GB', { ...zone, hour: '2-digit', minute: '2-digit' });

/** `Tue 15 Dec, 18:00–19:30 UK time` */
export function classTime(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  return `${dayOf(start)}, ${clock.format(start)}–${clock.format(new Date(endsAt))} UK time`;
}

/** `Tue 15 Dec at 17:45 UK time` */
export function moment(at: string): string {
  const date = new Date(at);
  return `${dayOf(date)} at ${clock.format(date)} UK time`;
}

export function timeOfDay(ms: number): string {
  return clock.format(new Date(ms));
}

function dayOf(date: Date): string {
  return day.format(date).replace(',', '');
}
