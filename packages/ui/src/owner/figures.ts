import { formatCount } from '@zaki/i18n';
import { compare, isPositive, isZero, quotient, round, share, subtract } from '../decimal.js';

/**
 * Figures as an owner reads them from across the room: whole dinars and millions. The exact
 * amount stays one touch away. Everything works on the text, never on a float.
 */

const MINUS = '−';

/** `"3842600.4000"` → `3 842 600`, with a true minus sign, which is as wide as the digits. */
export function dinars(value: string): string {
  const whole = round(value, 0).replace(/\.0+$/, '');
  return formatCount(BigInt(whole)).replace('-', MINUS);
}

export type Scale = 'millions' | 'thousands';
export interface Day {
  readonly date: string;
  readonly ttc: string;
}

/** Below a million a day, millions would show only zeros. */
export const scaleOf = (days: readonly Day[]): Scale =>
  days.some(({ ttc }) => compare(ttc, '1000000') >= 0) ? 'millions' : 'thousands';

/** `"3842600.0000"` in millions → `3,8`, or `3,84` for the day that matters. */
export function short(value: string, scale: Scale, places: 1 | 2 = 1): string {
  const size = quotient(value, scale === 'millions' ? '1000000' : '1000');
  if (scale === 'thousands') return dinars(size);
  // One decimal is ten times the figure, rounded, then the comma put back.
  const steps = places === 1 ? '100000' : '10000';
  const digits = round(quotient(value, steps), 0).replace(/\.0+$/, '');
  const [, sign = '', bare = '0'] = /^(-?)(\d+)$/.exec(digits) ?? [];
  const padded = bare.padStart(places + 1, '0');
  return `${sign && MINUS}${padded.slice(0, -places)},${padded.slice(-places)}`;
}

/** The height of each bar, in percent. A day of refunds has none: its figure says it. */
export function heights(days: readonly Day[]): number[] {
  const top = days.reduce((most, { ttc }) => (compare(ttc, most) > 0 ? ttc : most), '0');
  return days.map(({ ttc }) => (isPositive(ttc) ? share(ttc, top) : 0));
}

export type Verdict =
  | { readonly kind: 'best' }
  | { readonly kind: 'more' | 'less'; readonly rate: string; readonly date: string }
  | null;

/** How today compares: the best of two weeks, or against the same day last week. */
export function verdict(days: readonly Day[]): Verdict {
  const today = days.at(-1);
  if (!today || !isPositive(today.ttc)) return null;
  const before = days.slice(0, -1);
  if (
    before.some(({ ttc }) => isPositive(ttc)) &&
    before.every(({ ttc }) => compare(ttc, today.ttc) < 0)
  ) {
    return { kind: 'best' };
  }
  const lastWeek = days.at(-8);
  if (!lastWeek || !isPositive(lastWeek.ttc)) return null;
  const gap = subtract(today.ttc, lastWeek.ttc);
  if (isZero(gap)) return null;
  const more = isPositive(gap);
  const rate = quotient(more ? gap : gap.slice(1), lastWeek.ttc);
  return { kind: more ? 'more' : 'less', rate: percent(rate), date: lastWeek.date };
}
/** `"0.1240"` → `12 %`. */
const percent = (ratio: string): string => `${dinars(quotient(ratio, '0.01'))}\u00a0%`;
