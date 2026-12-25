/** Calendar dates as `YYYY-MM-DD` and months as `YYYY-MM`. Both compare as plain strings. */
export type IsoDate = string;
export type Period = string;

const DAY_MS = 86_400_000;
const at = (date: IsoDate) => Date.parse(`${date}T00:00:00Z`);
const iso = (ms: number): IsoDate => new Date(ms).toISOString().slice(0, 10);

export const addDays = (date: IsoDate, days: number): IsoDate => iso(at(date) + days * DAY_MS);
/** 1 is Monday, 5 Friday, 7 Sunday. */
export const weekday = (date: IsoDate): number => new Date(at(date)).getUTCDay() || 7;
export const isDate = (date: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(at(date)) && iso(at(date)) === date;

export const periodOf = (date: IsoDate): Period => date.slice(0, 7);
export const period = (year: number, month: number): Period =>
  `${year}-${String(month).padStart(2, '0')}`;
export const yearOf = (p: string): number => Number(p.slice(0, 4));
export const monthOf = (p: string): number => Number(p.slice(5, 7));
export function addMonths(p: Period, months: number): Period {
  const index = yearOf(p) * 12 + monthOf(p) - 1 + months;
  return period(Math.floor(index / 12), (index % 12) + 1);
}
export const firstDay = (p: Period): IsoDate => `${p}-01`;
export const lastDay = (p: Period): IsoDate => addDays(firstDay(addMonths(p, 1)), -1);

export function datesBetween(from: IsoDate, to: IsoDate): IsoDate[] {
  const days: IsoDate[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}
export const datesOf = (p: Period): IsoDate[] => datesBetween(firstDay(p), lastDay(p));

/** Full years between two dates. */
export function fullYears(from: IsoDate, to: IsoDate): number {
  const years = yearOf(to) - yearOf(from);
  return Math.max(0, to.slice(5) < from.slice(5) ? years - 1 : years);
}

/** Algeria keeps UTC+1 all year. */
export const algiersInstant = (date: IsoDate, time: string): Date =>
  new Date(`${date}T${time}:00+01:00`);
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Algiers',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export const algiersClock = (instant: Date): string => clock.format(instant);
