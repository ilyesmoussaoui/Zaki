import { cx, useLocale } from '@zaki/ui';
import type { ReactNode } from 'react';
import { useT } from '../messages.js';
import { FIRST_YEAR, monthsOf, thisMonth, useCalendar, yearOf } from './calendar.js';

const ARROW =
  'grid size-8 place-items-center text-[19px] leading-none hover:bg-well disabled:text-rule rtl:-scale-x-100';

/** Something with a before and an after: a month, a year. */
export function Stepper({
  label,
  onStep,
  canGoBack = true,
  canGoOn = true,
  before,
  after,
}: {
  label: ReactNode;
  onStep: (step: 1 | -1) => void;
  canGoBack?: boolean;
  canGoOn?: boolean;
  before: string;
  after: string;
}) {
  return (
    <div className="flex items-center gap-1 text-[16px] font-semibold">
      <button
        type="button"
        aria-label={before}
        disabled={!canGoBack}
        className={ARROW}
        onClick={() => {
          onStep(-1);
        }}
      >
        <span aria-hidden>‹</span>
      </button>
      <span className="min-w-12 text-center" aria-live="polite">
        {label}
      </span>
      <button
        type="button"
        aria-label={after}
        disabled={!canGoOn}
        className={ARROW}
        onClick={() => {
          onStep(1);
        }}
      >
        <span aria-hidden>›</span>
      </button>
    </div>
  );
}

export function YearStepper({
  year,
  last = yearOf(thisMonth()) + 1,
  onChange,
}: {
  year: number;
  /** The last year to look at. A report has nothing to say about next year. */
  last?: number;
  onChange: (year: number) => void;
}) {
  const t = useT();
  return (
    <Stepper
      label={<span className="figure">{year}</span>}
      before={t('year.before')}
      after={t('year.after')}
      canGoBack={year > FIRST_YEAR}
      canGoOn={year < last}
      onStep={(step) => {
        onChange(year + step);
      }}
    />
  );
}

/** The twelve months of the year, each with where it stands. */
export function MonthStrip({
  year,
  current,
  stateOf,
  onChoose,
  last,
}: {
  year: number;
  current: string;
  stateOf: (period: string) => { text: string; tone?: 'ok' | 'warn' | undefined };
  onChoose: (period: string) => void;
  /** The last month that can be chosen. All of them without it. */
  last?: string;
}) {
  const t = useT();
  const { month, shortMonth } = useCalendar();
  return (
    <div
      role="group"
      aria-label={t('month.label')}
      className="grid grid-cols-6 border-y border-ink lg:grid-cols-12"
    >
      {monthsOf(year).map((period) => {
        const active = period === current;
        const { text, tone } = stateOf(period);
        return (
          <button
            key={period}
            type="button"
            disabled={last !== undefined && period > last}
            aria-pressed={active}
            aria-label={`${month(period)}, ${text}`}
            onClick={() => {
              onChoose(period);
            }}
            className={cx(
              'min-w-0 border-s border-rule px-2.5 py-1.5 text-start -outline-offset-4! nth-[6n+1]:border-s-0 lg:nth-[7]:border-s',
              active ? 'bg-ink text-sheet focus-visible:outline-bl!' : 'enabled:hover:bg-well',
              'disabled:text-ink3',
              !active && (tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : 'text-ink2'),
            )}
          >
            <span className="block truncate text-[14px] font-medium first-letter:uppercase">
              {shortMonth(period)}
            </span>
            <span className="block truncate text-label">{text}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Back and forward keys. They point the way the page reads. */
export function useArrows(): { before: string; after: string } {
  const { locale } = useLocale();
  const [before, after] =
    locale === 'ar' ? ['Alt+ArrowRight', 'Alt+ArrowLeft'] : ['Alt+ArrowLeft', 'Alt+ArrowRight'];
  return { before, after };
}
