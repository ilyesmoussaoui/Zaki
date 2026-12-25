import type { api } from '@zaki/contracts';
import { formatAmount, formatQuantity, formatRate } from '@zaki/i18n';
import {
  compare,
  isNegative,
  isPositive,
  isZero,
  multiply,
  negate,
  quotient,
  round,
  subtract,
} from '../decimal.js';
import { lastDayOf, monthsOf, yearOf } from '../shared/calendar.js';
import type { useT } from './messages.js';

const MILLION = '1000000';
const THOUSAND = '1000';
const size = (value: string) => (isNegative(value) ? negate(value) : value);

/** `3842600` as `3,84 M`: enough above a bar, never where the exact amount matters.
 * `inMonth` is the narrow strip of the twelve months. */
export function shorten(
  value: string,
  t: ReturnType<typeof useT>,
  million: 'million' | 'inMonth' = 'million',
): string {
  const [step, unit] =
    compare(size(value), MILLION) >= 0
      ? [MILLION, 'million' as const]
      : compare(size(value), THOUSAND) >= 0
        ? [THOUSAND, 'thousand' as const]
        : ['1', null];
  const short = formatQuantity(round(quotient(value, step), unit === 'million' ? 2 : 0));
  return unit ? t(`short.${unit === 'million' ? million : unit}`, { value: short }) : short;
}

const signed = (value: string, text: string) => (isPositive(value) ? `+${text}` : text);

/** How far from the period before, in percent. Nothing to compare gives null. */
export function change(now: string, before: string): { text: string; up: boolean } | null {
  if (!isPositive(before) || compare(now, before) === 0) return null;
  const percent = quotient(multiply(subtract(now, before), '100'), before);
  const short = round(percent, 0);
  return isZero(short) ? null : { text: signed(short, formatRate(short)), up: isPositive(short) };
}
/** A rate moves in points, not in percent. */
export function points(now: string | null, before: string | null): string | null {
  if (now === null || before === null) return null;
  const gap = subtract(now, before);
  return isZero(gap) ? null : signed(gap, formatQuantity(gap));
}
export const signedAmount = (value: string) => signed(value, formatAmount(value));

/** Every day of the month, or every month of the year: a day off is a gap, not a hole. */
export function stepsOf(period: string): string[] {
  if (period.length === 4) return monthsOf(yearOf(period));
  const last = lastDayOf(period).slice(8);
  return Array.from({ length: 31 }, (_, index) => String(index + 1).padStart(2, '0'))
    .filter((day) => day <= last)
    .map((day) => `${period}-${day}`);
}

type Subject = Pick<api.SalesReport['rows'][number], 'id' | 'code' | 'name' | 'nameAr'>;
export const keyOf = (row: Subject): string => row.id ?? 'none';

/** A cell a spreadsheet must read as text, even when a client's name starts like a formula. */
const cell = (text: string) =>
  `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
/** With a comma, as Excel expects in French. */
const number = (value: string) => value.replace('.', ',');

export type Cell = { text: string } | { figure: string | null };
export function toCsv(rows: readonly (readonly Cell[])[]): string {
  const line = (cells: readonly Cell[]) =>
    cells
      .map((item) =>
        'text' in item ? cell(item.text) : item.figure === null ? '' : number(item.figure),
      )
      .join(';');
  // The mark tells Excel that the accents and the Arabic are UTF-8.
  return `\uFEFF${rows.map(line).join('\r\n')}\r\n`;
}
export function saveFile(name: string, text: string) {
  const address = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = address;
  link.download = name;
  link.click();
  URL.revokeObjectURL(address);
}
