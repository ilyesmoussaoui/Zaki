import { cx } from '@zaki/ui';
import { formatAmount, formatQuantity, formatRate } from '@zaki/i18n';
import type { CSSProperties } from 'react';
import { compare, isPositive, share, subtract } from '../decimal.js';
import { useT } from './messages.js';

export interface Step {
  readonly from: string;
  readonly rate: string;
}
export type Mode = 'PROGRESSIVE' | 'WHOLE';

const LOWEST = 16;
const HIGHEST = 84;

/**
 * A scale of rates as a staircase: each step is as high as its rate, and fills up as money
 * comes in. When the rate reached counts for the whole month, only that step is dark.
 */
export function Staircase({
  steps,
  mode,
  base = null,
}: {
  steps: readonly Step[];
  mode: Mode;
  /** What the month holds. Null shows the scale alone. */
  base?: string | null;
}) {
  const t = useT();
  const best = steps.reduce((top, { rate }) => (compare(rate, top) > 0 ? rate : top), '0');
  const heightOf = (rate: string) =>
    isPositive(best) ? LOWEST + ((HIGHEST - LOWEST) * share(rate, best)) / 100 : LOWEST;
  const reached = base === null ? -1 : steps.findLastIndex(({ from }) => compare(base, from) >= 0);
  const filled = (index: number): number => {
    const step = steps[index];
    if (base === null || !step || !isPositive(base) || index > reached) return 0;
    const next = steps[index + 1];
    if (index < reached || !next) return 100;
    return share(subtract(base, step.from), subtract(next.from, step.from));
  };
  const next = base === null ? undefined : steps[Math.max(reached, 0) + 1];
  return (
    <div>
      <ol aria-label={t('scale.steps')} className="flex items-end gap-[3px]">
        {steps.map((step, index) => {
          const size: CSSProperties = { blockSize: heightOf(step.rate) };
          const fill: CSSProperties = { inlineSize: `${filled(index)}%` };
          const current = index === reached && base !== null && isPositive(base);
          return (
            <li key={index} className="min-w-0 flex-1">
              <span
                className={cx(
                  'figure block pb-1 text-[17px] leading-none rtl:text-right',
                  current ? 'font-semibold text-carbon' : 'text-ink2',
                )}
              >
                {formatRate(step.rate)}
              </span>
              <span className="relative block bg-rule2" style={size}>
                <span
                  className={cx(
                    'absolute inset-y-0 start-0',
                    mode === 'WHOLE' && index < reached ? 'bg-carbon/25' : 'bg-carbon',
                  )}
                  style={fill}
                />
              </span>
              <span className="figure block border-t border-ink pt-1 text-label text-ink2 rtl:text-right">
                {formatQuantity(step.from)}
              </span>
            </li>
          );
        })}
      </ol>
      {base !== null && steps.length > 1 && (
        <p className="mt-2 font-medium">
          {next
            ? t('scale.next', {
                amount: formatAmount(subtract(next.from, isPositive(base) ? base : '0')),
                // Isolated, or Arabic would put the percent sign before the number.
                rate: `\u2066${formatRate(next.rate)}\u2069`,
              })
            : t('scale.top')}
        </p>
      )}
    </div>
  );
}
