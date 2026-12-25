/** `YYYY-MM-DD`, a calendar date in Africa/Algiers. */
export type IsoDate = string;

const DAY = 86_400_000;
export const addDays = (date: IsoDate, days: number): IsoDate =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: IsoDate, to: IsoDate): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Algiers',
  hour: '2-digit',
  minute: '2-digit',
});
/** `HH:MM` in Algiers. */
export const timeOf = (instant: Date): string => clock.format(instant);
