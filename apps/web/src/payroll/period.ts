import { algiersDate, type Locale } from '@zaki/i18n';
import { useLocale } from '@zaki/ui';
import { useMemo } from 'react';

/** A month as the API writes it: `2026-03`. */
export const PERIOD = /^20\d{2}-(0[1-9]|1[0-2])$/;
/** The first year Zaki can pay. The API refuses earlier ones. */
export const FIRST_YEAR = 2025;

export const today = (): string => algiersDate(new Date());
export const thisMonth = (): string => today().slice(0, 7);
export const yearOf = (period: string): number => Number(period.slice(0, 4));
export const monthsOf = (year: number): string[] =>
  Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`);
/** `2026-12` and 1 give `2027-01`. */
export function shiftMonth(period: string, step: number): string {
  const date = new Date(`${period}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + step);
  return date.toISOString().slice(0, 7);
}
export function lastDayOf(period: string): string {
  const date = new Date(`${shiftMonth(period, 1)}-01T00:00:00Z`);
  date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}
/** ISO weekday: Monday is 1, Friday 5. */
export const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

const tag = (locale: Locale) => (locale === 'ar' ? 'ar-DZ-u-nu-latn' : 'fr-FR');

/** Names of months and days in the language of the screen. */
export function useCalendar() {
  const { locale } = useLocale();
  return useMemo(() => {
    const text = (options: Intl.DateTimeFormatOptions) => {
      const format = new Intl.DateTimeFormat(tag(locale), { ...options, timeZone: 'UTC' });
      return (date: string) =>
        format.format(new Date(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`));
    };
    return {
      month: text({ month: 'long', year: 'numeric' }),
      shortMonth: text({ month: 'short' }),
      day: text({ weekday: 'long', day: 'numeric', month: 'long' }),
      weekday: text({ weekday: 'long' }),
      weekdayLetter: text({ weekday: 'narrow' }),
    };
  }, [locale]);
}
