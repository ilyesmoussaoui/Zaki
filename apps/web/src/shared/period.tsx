import { FilterSelect } from './ledger.js';
import { useT } from '../messages.js';

/** `YYYY-MM` of the month `back` months before the one of `today`. */
export function monthBefore(today: string, back: number): string {
  const date = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - back);
  return date.toISOString().slice(0, 7);
}
export const endOf = (month: string): string => {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
};

export type Period = 'any' | 'today' | 'month' | 'last';
export function periodOf(period: Period, today: string): { from?: string; to?: string } {
  if (period === 'today') return { from: today, to: today };
  if (period === 'month') return { from: `${today.slice(0, 7)}-01` };
  if (period === 'last') {
    const month = monthBefore(today, 1);
    return { from: `${month}-01`, to: endOf(month) };
  }
  return {};
}

export function PeriodSelect({
  value,
  onChange,
}: {
  value: Period;
  onChange: (period: Period) => void;
}) {
  const t = useT();
  return (
    <FilterSelect
      label={t('period.label')}
      value={value}
      options={(['any', 'today', 'month', 'last'] as const).map((period) => ({
        value: period,
        label: t(`period.${period}`),
      }))}
      onChange={onChange}
    />
  );
}
