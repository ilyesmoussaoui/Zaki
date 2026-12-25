/** Calendar dates in Algiers, as `YYYY-MM-DD`. They compare correctly as text. */
export type IsoDate = string;

const DAY_MS = 86_400_000;

export const toDbDate = (date: IsoDate): Date => new Date(`${date}T00:00:00.000Z`);
export const fromDbDate = (date: Date): IsoDate => date.toISOString().slice(0, 10);
export const fromNullableDate = (date: Date | null): IsoDate | null => date && fromDbDate(date);

export const addDays = (date: IsoDate, days: number): IsoDate =>
  fromDbDate(new Date(toDbDate(date).getTime() + days * DAY_MS));
/** Negative when `to` is earlier. */
export const daysBetween = (from: IsoDate, to: IsoDate): number =>
  (toDbDate(to).getTime() - toDbDate(from).getTime()) / DAY_MS;

export const monthOf = (date: IsoDate): string => date.slice(0, 7);
export function monthRange(month: string): { from: IsoDate; to: IsoDate } {
  const from = `${month}-01`;
  const start = toDbDate(from);
  const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return { from, to: addDays(fromDbDate(next), -1) };
}
