import { Button, useLocale } from '@zaki/ui';
import { algiersDate, formatMonth } from '@zaki/i18n';
import { monthBefore } from '../shared/period.js';
import { useT } from './messages.js';

export const COMMISSIONS = '/sales/commissions';
export const PLANS = `${COMMISSIONS}/plans`;

export const thisMonth = () => algiersDate(new Date()).slice(0, 7);
/** The first days of a month are spent on the one before. */
export const usualMonth = () => {
  const today = algiersDate(new Date());
  return Number(today.slice(8)) <= 10 ? monthBefore(today, 1) : today.slice(0, 7);
};
export function useMonthName() {
  const { locale } = useLocale();
  return (month: string) => formatMonth(month, locale);
}

/** One month at a time, from the current one back. */
export function MonthNav({
  month,
  onChange,
}: {
  month: string;
  onChange: (month: string) => void;
}) {
  const t = useT();
  const nameOf = useMonthName();
  const step = (by: number) => {
    onChange(monthBefore(`${month}-01`, -by));
  };
  // The browser already mirrors these two characters in Arabic.
  const arrow = 'w-10 px-0! text-[20px]';
  return (
    <div className="flex items-center gap-2">
      <Button
        className={arrow}
        aria-label={t('month.previous')}
        onClick={() => {
          step(-1);
        }}
      >
        ‹
      </Button>
      <span aria-live="polite" className="min-w-[150px] text-center text-name">
        {nameOf(month)}
      </span>
      <Button
        className={arrow}
        aria-label={t('month.next')}
        disabled={month >= thisMonth()}
        onClick={() => {
          step(1);
        }}
      >
        ›
      </Button>
    </div>
  );
}
