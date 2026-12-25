import { cx, useLocale } from '@zaki/ui';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { compare, isNegative, isPositive, isZero, negate, share, sum } from '../decimal.js';

export interface Bar {
  key: string;
  /** Under the bar: a day number, a short month. */
  tick: string;
  /** In words: "jeudi 24 décembre". */
  title: string;
  value: string;
  /** Beside the amount in the line above the chart. */
  note?: string | undefined;
  /** A Friday, or a day that has not come. */
  quiet?: boolean;
}

/**
 * One bar for each day or month. The line above names the bar under the pointer, or the one
 * reached with the arrow keys, with its exact amount.
 */
export function Bars({
  title,
  bars,
  start,
  exact,
  short,
  onOpen,
}: {
  title: string;
  bars: readonly Bar[];
  /** The bar shown first: today, or the best one. */
  start: string | undefined;
  exact: (value: string) => ReactNode;
  short: (value: string) => string;
  onOpen?: ((key: string) => void) | undefined;
}) {
  const { locale } = useLocale();
  const [chosen, setChosen] = useState<string>();
  const at = Math.max(
    0,
    bars.findIndex((bar) => bar.key === (chosen ?? start)),
  );
  const active = bars[at];

  const top = bars.reduce((most, { value }) => (compare(value, most) > 0 ? value : most), '0');
  const low = bars.reduce((least, { value }) => (compare(value, least) < 0 ? value : least), '0');
  const below = negate(low);
  const span = sum([top, below]);
  const best = bars.find((bar) => isPositive(bar.value) && compare(bar.value, top) === 0);
  const roomy = bars.length <= 12;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const forward = locale === 'ar' ? 'ArrowLeft' : 'ArrowRight';
    const back = locale === 'ar' ? 'ArrowRight' : 'ArrowLeft';
    if (event.key === 'Enter' && active && onOpen) onOpen(active.key);
    const step = event.key === forward ? 1 : event.key === back ? -1 : 0;
    const next = step && bars[at + step];
    if (!next) return;
    event.preventDefault();
    setChosen(next.key);
  };

  return (
    <figure className="flex min-w-0 flex-col">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <span className="text-[15px] font-semibold">{title}</span>
        {active && (
          <span aria-live="polite" className="text-ink2">
            <span className="inline-block first-letter:uppercase">{active.title}</span>
            <span className="ms-2.5 text-[16px] font-semibold text-ink">{exact(active.value)}</span>
            {active.note && <span className="ms-2.5">{active.note}</span>}
          </span>
        )}
      </figcaption>
      <div
        role="group"
        tabIndex={0}
        aria-label={title}
        onKeyDown={onKeyDown}
        onPointerLeave={() => {
          setChosen(undefined);
        }}
        className="mt-2 flex min-h-[210px] flex-1 outline-offset-4"
      >
        {bars.map((bar) => {
          const isActive = bar === active;
          const minus = isNegative(bar.value);
          const amount = minus ? negate(bar.value) : bar.value;
          // Thirty figures would run into each other. The line above names the active bar.
          const named = !isZero(bar.value) && (roomy || bar === best);
          return (
            <div
              key={bar.key}
              className={cx('flex min-w-0 flex-1 flex-col', onOpen && 'cursor-pointer')}
              onPointerEnter={() => {
                setChosen(bar.key);
              }}
              onClick={
                onOpen &&
                (() => {
                  onOpen(bar.key);
                })
              }
            >
              {/* The room above is for the figure of the tallest bar. */}
              <div className="flex flex-1 flex-col pt-8">
                <div
                  className="relative border-b border-ink"
                  style={{ blockSize: `${isZero(span) ? 100 : share(top, span)}%` }}
                >
                  {!minus && <Column amount={amount} whole={top} isActive={isActive} />}
                  {named && (
                    <span
                      className={cx(
                        'pointer-events-none absolute flex justify-center text-center font-figure text-label leading-[1.2] font-semibold',
                        // The Arabic unit is a whole word: it goes under the figure.
                        roomy ? 'inset-x-0' : 'inset-x-1/2 w-0 whitespace-nowrap',
                      )}
                      style={{ insetBlockEnd: `calc(${minus ? 0 : share(amount, top)}% + 2px)` }}
                    >
                      {short(bar.value)}
                    </span>
                  )}
                </div>
                <div className="relative flex-1">
                  {minus && <Column amount={amount} whole={below} isActive={isActive} down />}
                </div>
              </div>
              <span
                className={cx(
                  'figure pt-1.5 text-center text-label',
                  isActive ? 'font-semibold' : bar.quiet ? 'text-ink3' : 'text-ink2',
                )}
              >
                {bar.tick}
              </span>
            </div>
          );
        })}
      </div>
    </figure>
  );
}

function Column({
  amount,
  whole,
  isActive,
  down = false,
}: {
  amount: string;
  whole: string;
  isActive: boolean;
  down?: boolean;
}) {
  if (isZero(amount)) return null;
  return (
    <div
      className={cx(
        'absolute inset-x-[12%]',
        down ? 'top-0 rounded-b-paper' : 'bottom-0 rounded-t-paper',
        down ? (isActive ? 'bg-stamp' : 'bg-stamp/45') : isActive ? 'bg-carbon' : 'bg-carbon/40',
      )}
      // A small sale still leaves a mark.
      style={{ blockSize: `max(2px, ${share(amount, whole)}%)` }}
    />
  );
}
