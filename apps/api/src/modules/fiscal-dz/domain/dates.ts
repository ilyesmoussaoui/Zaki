/** `YYYY-MM-DD` */
export type IsoDate = string;
/** First day of a month, `YYYY-MM-01`. */
export type MonthStart = string;

/** The value PostgreSQL stores in a DATE column. */
export const toDbDate = (date: IsoDate): Date => new Date(`${date}T00:00:00.000Z`);
export const fromDbDate = (date: Date): IsoDate => date.toISOString().slice(0, 10);

export const monthOf = (date: IsoDate): MonthStart => `${date.slice(0, 7)}-01`;

export function addMonths(month: MonthStart, count: number): MonthStart {
  const [year = NaN, index = NaN] = month.split('-').map(Number);
  return fromDbDate(new Date(Date.UTC(year, index - 1 + count, 1)));
}

export const lastDayOf = (month: MonthStart): IsoDate =>
  fromDbDate(new Date(toDbDate(addMonths(month, 1)).getTime() - 86_400_000));

export const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
