import { cx, DateText, Figure } from '@zaki/ui';
import { algiersDate, formatAmount, formatQuantity } from '@zaki/i18n';
import type { ReactNode } from 'react';
import { isZero, share, sum } from '../decimal.js';
import type { ChargeKind, ImportFile } from './files.js';
import { useT } from './messages.js';

/** `× 1,2164`, always four decimals so that a column lines up. Dotted while a charge is a guess. */
export function Coefficient({
  value,
  estimated = false,
}: {
  value: string | null;
  estimated?: boolean;
}) {
  const t = useT();
  if (value === null) return null;
  return (
    <span
      dir="ltr"
      title={estimated ? t('cost.estimated') : undefined}
      className={cx('figure inline-block', estimated && 'border-b border-dotted border-ink2')}
    >
      × {value.replace('.', ',')}
      {estimated && <span className="sr-only"> {t('cost.estimated')}</span>}
    </span>
  );
}

type Step = { key: string; label: string; date: string | null; done: boolean };

/** Where the goods are. Each stop keeps the day it was passed. */
export function Journey({ file }: { file: ImportFile }) {
  const t = useT();
  if (file.status === 'CANCELLED') return null;
  const received = file.receivedOn !== null;
  const steps: Step[] = [
    {
      key: 'ordered',
      label: t('step.opened'),
      date: algiersDate(new Date(file.createdAt)),
      done: true,
    },
    {
      key: 'shipped',
      label: t('step.shipped'),
      date: file.shippedOn,
      done: received || file.shippedOn !== null,
    },
    {
      key: 'arrived',
      label: t('step.arrived'),
      date: file.arrivedOn,
      done: received || file.arrivedOn !== null,
    },
    {
      key: 'declared',
      label: t('step.declared'),
      date: file.d10Date,
      done: received || file.d10Date !== null,
    },
    { key: 'received', label: t('step.received'), date: file.receivedOn, done: received },
    { key: 'closed', label: t('step.closed'), date: null, done: file.status === 'CLOSED' },
  ];
  const at = steps.findLastIndex((step) => step.done);
  return (
    <ol aria-label={t('step.label')} className="grid grid-cols-6 border-y border-ink bg-well">
      {steps.map((step, index) => (
        <li
          key={step.key}
          aria-current={index === at ? 'step' : undefined}
          className={cx('relative min-w-0 px-2 pt-6 pb-2 first:ps-5', !step.done && 'text-ink3')}
        >
          {/* The road: solid behind the goods, ruled ahead of them. */}
          <span
            aria-hidden
            className={cx(
              'absolute start-0 end-0 top-[13px] h-0.5',
              index < at ? 'bg-ink' : 'bg-rule',
              index === 0 && 'start-5',
              index === steps.length - 1 && 'hidden',
            )}
          />
          <span
            aria-hidden
            className={cx(
              'absolute start-2 top-2 size-3',
              index === 0 && 'start-5',
              step.done ? 'bg-ink' : 'border-[1.5px] border-ink3 bg-well',
              index === at && 'outline-2 outline-offset-2 outline-ink',
            )}
          />
          <span className={cx('block truncate text-[13px]', index === at && 'font-semibold')}>
            {step.label}
          </span>
          <span className="block h-[18px] text-[13px]">
            {step.date && <DateText value={step.date} />}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * How the cost is built, from the price of the goods to the warehouse. Each bar starts where the
 * one before ended, so the last one is the whole. Estimates are hollow.
 */
export function CostStairs({ file }: { file: ImportFile }) {
  const t = useT();
  const steps: {
    key: string;
    label: ReactNode;
    amount: string;
    look: string;
    estimated: boolean;
  }[] = [
    {
      key: 'goods',
      label: t('cost.goods'),
      amount: file.goodsDzd,
      look: 'bg-ink',
      estimated: false,
    },
    ...file.chargesByKind.map((row) => ({
      key: row.kind,
      label: t(`charge.${row.kind satisfies ChargeKind | 'TVA_NOT_RECOVERED'}`),
      amount: row.amount,
      look: row.isEstimated ? 'border border-ink2 bg-sheet' : 'bg-ink3',
      estimated: row.isEstimated,
    })),
  ];
  return (
    <dl>
      {steps.map((step, index) => {
        const before = sum(steps.slice(0, index).map((other) => other.amount));
        return (
          <div key={step.key} className="py-[5px]">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="min-w-0 truncate">
                {step.label}
                {step.estimated && (
                  <span className="text-label text-ink2"> · {t('cost.estimate')}</span>
                )}
              </dt>
              <dd className="figure text-[16px]">{formatAmount(step.amount)}</dd>
            </div>
            <div aria-hidden className="mt-0.5 h-1.5 bg-rule2">
              {!isZero(step.amount) && (
                <div
                  className={cx('h-full min-w-0.5', step.look)}
                  style={{
                    marginInlineStart: `${share(before, file.landedDzd)}%`,
                    width: `${share(step.amount, file.landedDzd)}%`,
                  }}
                />
              )}
            </div>
          </div>
        );
      })}
    </dl>
  );
}

/** An amount in the currency of the file. */
export const Foreign = ({ value, code }: { value: string; code: string }) => (
  <Figure className="whitespace-nowrap">
    {formatAmount(value)} {code}
  </Figure>
);
export const RateText = ({ value }: { value: string }) => (
  <Figure>{formatQuantity(value.replace(/(\.\d{4})\d+$/, '$1'))}</Figure>
);
