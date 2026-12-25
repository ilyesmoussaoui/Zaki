/** `YYYY-MM` */
export type Month = string;
export type IsoDate = string;

export const monthOf = (date: IsoDate): Month => date.slice(0, 7);
export const firstDay = (month: Month): IsoDate => `${month}-01`;

function shift(month: Month, by: number): Month {
  const [year = 0, number = 0] = month.split('-').map(Number);
  const index = year * 12 + number - 1 + by;
  const next = Math.floor(index / 12);
  return `${String(next).padStart(4, '0')}-${String(index - next * 12 + 1).padStart(2, '0')}`;
}
export const monthsBefore = (month: Month, count: number): Month => shift(month, -count);

export function lastDay(month: Month): IsoDate {
  const end = new Date(`${firstDay(shift(month, 1))}T00:00:00.000Z`);
  end.setUTCDate(0);
  return end.toISOString().slice(0, 10);
}
