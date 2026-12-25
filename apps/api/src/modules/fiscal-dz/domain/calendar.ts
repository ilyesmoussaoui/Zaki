import { fromDbDate, toDbDate, type IsoDate } from './dates.js';

/** Paid public holidays with a fixed date, `MM-DD`. */
const FIXED_HOLIDAYS = new Set(['01-01', '01-12', '05-01', '07-05', '11-01']);
const FRIDAY = 5;
const SATURDAY = 6;

/**
 * The day itself, or the first open day after it. Religious holidays follow the moon and are
 * announced each year, so they are not counted: the real deadline can only be later.
 */
export function nextOpenDay(date: IsoDate): IsoDate {
  const day = toDbDate(date);
  while (
    [FRIDAY, SATURDAY].includes(day.getUTCDay()) ||
    FIXED_HOLIDAYS.has(fromDbDate(day).slice(5))
  ) {
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return fromDbDate(day);
}
