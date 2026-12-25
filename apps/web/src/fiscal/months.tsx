import { cx, Figure, Link } from '@zaki/ui';
import type { Locale } from '@zaki/i18n';
import { useEffect, useRef } from 'react';
import { useT } from './messages.js';

/** `2026-12` → `décembre 2026`, `ديسمبر 2026`. Months have the names used in Algeria. */
export const monthName = (
  month: string,
  locale: Locale,
  { short = false, year = true }: { short?: boolean; year?: boolean } = {},
): string =>
  new Intl.DateTimeFormat(locale === 'ar' ? 'ar-DZ' : locale, {
    timeZone: 'UTC',
    month: short ? 'short' : 'long',
    ...(year ? { year: 'numeric' } : {}),
    numberingSystem: 'latn',
  }).format(new Date(`${month}-01T00:00:00Z`));
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const monthsOf = (year: number): string[] =>
  Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`);

/** `‹ 2026 ›`, for what is declared year by year. */
export function YearStep({
  year,
  latest,
  hrefOf,
}: {
  year: number;
  latest: number;
  hrefOf: (year: number) => string;
}) {
  const t = useT();
  const step = (to: number, label: string, sign: string) =>
    to > latest ? null : (
      <Link
        href={hrefOf(to)}
        aria-label={`${label}, ${to}`}
        className="grid size-9 place-items-center text-[20px] font-semibold hover:bg-well"
      >
        <span aria-hidden className="rtl:-scale-x-100">
          {sign}
        </span>
      </Link>
    );
  return (
    <div className="flex items-center text-[16px] font-semibold">
      {step(year - 1, t('months.previousYear'), '‹')}
      <Figure>{year}</Figure>
      {step(year + 1, t('months.nextYear'), '›')}
    </div>
  );
}

export interface MonthState {
  text: string | null;
  tone?: 'ok' | 'bad' | undefined;
}

/** The twelve months of a year, each with where its declaration stands. */
export function MonthStrip({
  year,
  current,
  hrefOf,
  stateOf,
}: {
  year: number;
  current: string;
  hrefOf: (month: string) => string;
  /** Null for a month that has nothing to declare. */
  stateOf: (month: string) => MonthState | null;
}) {
  const t = useT();
  // On a narrow screen the strip scrolls, and the open month must be in it.
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  return (
    <nav ref={strip} aria-label={t('months.label')} className="overflow-x-auto border-y border-ink">
      <ul className="grid min-w-[900px] grid-cols-12">
        {monthsOf(year).map((month) => {
          const state = stateOf(month);
          const active = month === current;
          const name = sentence(monthName(month, t.locale, { short: true, year: false }));
          const box = 'block h-full border-s border-rule2 px-2 py-1.5 leading-snug';
          return (
            <li key={month}>
              {state ? (
                <Link
                  href={hrefOf(month)}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    box,
                    '-outline-offset-4!',
                    active
                      ? 'bg-ink text-sheet focus-visible:outline-bl!'
                      : cx(
                          'hover:bg-well',
                          state.tone === 'ok' && 'text-ok',
                          state.tone === 'bad' && 'text-stamp',
                        ),
                  )}
                >
                  {name}
                  {state.text !== null && (
                    <span className="block truncate text-label font-medium">{state.text}</span>
                  )}
                </Link>
              ) : (
                <span className={cx(box, 'text-ink3')}>{name}</span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
