/** Dates are `YYYY-MM-DD` in Africa/Algiers, which has no summer time: always UTC+1. */
export const startOfDay = (date: string): Date => new Date(`${date}T00:00:00.000+01:00`);

export function addDays(date: string, days: number): string {
  const day = new Date(`${date}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

export const firstOfMonth = (date: string): string => `${date.slice(0, 7)}-01`;

/** Whole days from `from` to `to`, never negative. */
export const daysLate = (from: string, to: string): number =>
  Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000));

/** After today's closing, money belongs to the next day (fiscal-dz.md, section 8). */
export const cashDay = (today: string, lastClosedOn: string | null): string =>
  lastClosedOn !== null && lastClosedOn >= today ? addDays(lastClosedOn, 1) : today;

/**
 * A van closes after each tour, so its cash keeps the real day, however many closings that day
 * has. The date still never goes back before the last closing.
 */
export const vanCashDay = (today: string, lastClosedOn: string | null): string =>
  lastClosedOn !== null && lastClosedOn > today ? lastClosedOn : today;

/**
 * True once an earlier day should have been closed. `graceTime` is `HH:MM` on the day after
 * the open one; past it the cashbox takes no more money until the closing.
 */
export function closingIsOverdue(input: {
  readonly oldestOpenDay: string | null;
  readonly now: Date;
  readonly graceTime: string;
}): boolean {
  if (input.oldestOpenDay === null) return false;
  const limit = new Date(`${addDays(input.oldestOpenDay, 1)}T${input.graceTime}:00.000+01:00`);
  return input.now >= limit;
}
