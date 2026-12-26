/** Months of an accounting year, as `YYYY-MM-DD`. Plain text: no time zone can move a date. */
export interface NewPeriod {
  readonly periodNo: number;
  readonly startsOn: string;
  readonly endsOn: string;
}

export const toDate = (date: string): Date => new Date(`${date}T00:00:00.000Z`);
export const toText = (date: Date): string => date.toISOString().slice(0, 10);

const monthStart = (date: string, months: number): string => {
  const year = Number.parseInt(date.slice(0, 4), 10);
  const index = year * 12 + Number.parseInt(date.slice(5, 7), 10) - 1 + months;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}-01`;
};
export function dayAfter(date: string): string {
  const day = toDate(date);
  day.setUTCDate(day.getUTCDate() + 1);
  return toText(day);
}
export function dayBefore(date: string): string {
  const day = toDate(date);
  day.setUTCDate(day.getUTCDate() - 1);
  return toText(day);
}
export const nextYearStart = (startsOn: string): string => monthStart(startsOn, 12);

/** `2027`, or `2027-2028` for a year that does not start in January. */
export function yearLabel(startsOn: string): string {
  const first = startsOn.slice(0, 4);
  const last = dayBefore(nextYearStart(startsOn)).slice(0, 4);
  return first === last ? first : `${first}-${last}`;
}

export const yearPeriods = (startsOn: string): NewPeriod[] =>
  Array.from({ length: 12 }, (_, i) => ({
    periodNo: i + 1,
    startsOn: monthStart(startsOn, i),
    endsOn: dayBefore(monthStart(startsOn, i + 1)),
  }));

/** Start of the year that contains `today`, for a company whose year starts in `startMonth`. */
export function yearStartOn(today: string, startMonth: number): string {
  const month = Number.parseInt(today.slice(5, 7), 10);
  return monthStart(today, -((month - startMonth + 12) % 12));
}

/** `VTE-2027-01-000012`: the numbers of a journal start again each month. */
export const entryNumber = (journalCode: string, startsOn: string, no: bigint): string =>
  `${journalCode}-${startsOn.slice(0, 7)}-${String(no).padStart(6, '0')}`;
