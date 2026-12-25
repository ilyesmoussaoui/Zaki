import { daysBetween, type IsoDate } from './calendar.js';
import { D, sum, text4, ZERO, type Money } from './money.js';

/** An open item: `remaining` is positive for a debt, negative for a credit. */
export interface AgedItem {
  readonly date: IsoDate;
  /** An item without a due date was due the day it was made. */
  readonly dueDate: IsoDate | null;
  readonly remaining: string;
}

export const BUCKETS = ['notDue', 'd0to30', 'd31to60', 'd61to90', 'over90', 'unallocated'] as const;
export type Bucket = (typeof BUCKETS)[number];
export type Aging = Readonly<Record<Bucket, Money>>;
export const NO_DEBT = Object.fromEntries(BUCKETS.map((b) => [b, ZERO])) as Record<Bucket, Money>;

/** An invoice due today is not late. From the next day it is in the first bucket. */
export function bucketOf(item: AgedItem, asOf: IsoDate): Bucket {
  if (D(item.remaining).lte(ZERO)) return 'unallocated';
  const late = daysBetween(item.dueDate ?? item.date, asOf);
  if (late <= 0) return 'notDue';
  if (late <= 30) return 'd0to30';
  if (late <= 60) return 'd31to60';
  if (late <= 90) return 'd61to90';
  return 'over90';
}

export function age(items: Iterable<AgedItem>, asOf: IsoDate): Aging {
  const totals = { ...NO_DEBT };
  for (const item of items) {
    const bucket = bucketOf(item, asOf);
    totals[bucket] = totals[bucket].plus(D(item.remaining));
  }
  return totals;
}

export const agingView = (aging: Aging) => ({
  notDue: text4(aging.notDue),
  d0to30: text4(aging.d0to30),
  d31to60: text4(aging.d31to60),
  d61to90: text4(aging.d61to90),
  over90: text4(aging.over90),
  unallocated: text4(aging.unallocated),
  total: text4(sum(Object.values(aging))),
});
