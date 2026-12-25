import { D, Decimal, round4, ZERO } from '@zaki/fiscal-engine';
import {
  addDays,
  addMonths,
  datesBetween,
  firstDay,
  monthOf,
  period,
  periodOf,
  yearOf,
  type IsoDate,
} from './calendar.js';

export interface LeaveBalance {
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly earned: Decimal;
  readonly taken: Decimal;
  readonly left: Decimal;
}

/** Leave is counted in calendar days (law 90-11, art. 41), rest days included. */
export const calendarDays = (from: IsoDate, to: IsoDate): number => datesBetween(from, to).length;

/** 1 July of the reference year that contains the date (art. 40). */
const referenceStart = (date: IsoDate): IsoDate =>
  firstDay(period(monthOf(date) >= 7 ? yearOf(date) : yearOf(date) - 1, 7));

/** Months of work in a period. Fifteen days or more make a month (art. 43). */
function monthsWorked(from: IsoDate, to: IsoDate): number {
  let months = 0;
  for (let p = periodOf(from); p <= periodOf(to); p = addMonths(p, 1)) {
    const start = firstDay(p) > from ? firstDay(p) : from;
    const monthEnd = addDays(firstDay(addMonths(p, 1)), -1);
    const end = monthEnd < to ? monthEnd : to;
    if (start <= end && calendarDays(start, end) >= 15) months += 1;
  }
  return months;
}

/**
 * Leave earned in one reference year is taken in the next. So what is left today is what the
 * last full year and the current one gave, less what was taken since 1 July.
 */
export function leaveBalance(
  asOf: IsoDate,
  hiredOn: IsoDate,
  leftOn: IsoDate | null,
  daysPerMonth: Decimal,
  annualLeaves: readonly { readonly from: IsoDate; readonly to: IsoDate }[],
): LeaveBalance {
  const current = referenceStart(asOf);
  const previous = referenceStart(addDays(current, -1));
  const from = hiredOn > previous ? hiredOn : previous;
  const to = leftOn && leftOn < asOf ? leftOn : asOf;
  const earned = from > to ? ZERO : round4(daysPerMonth.times(D(String(monthsWorked(from, to)))));
  const taken = annualLeaves
    .filter((l) => l.to >= current)
    .reduce((total, l) => total + calendarDays(l.from > current ? l.from : current, l.to), 0);
  return { from, to, earned, taken: D(String(taken)), left: earned.minus(taken) };
}
