import { Amount, cx } from '@zaki/ui';
import { add, isPositive } from '@zaki/ui/decimal';
import { useT } from '../messages.js';

/** What is paid in the end: tax, and the crates that come back. */
export const owed = ({ ttc, deposits }: { ttc: string; deposits: string }): string =>
  add(ttc, deposits);

/** Pale while the server works out the new figures. The old ones stay readable. */
export const Pending = ({
  value,
  isCurrent,
  className,
}: {
  value: string | undefined;
  isCurrent: boolean;
  className?: string;
}) => {
  const t = useT();
  return (
    <span
      aria-live="polite"
      aria-busy={!isCurrent}
      className={cx('transition-opacity', !isCurrent && 'opacity-45', className)}
    >
      {value === undefined ? (
        <span aria-label={t('cart.pricing')}>…</span>
      ) : (
        <Amount value={value} />
      )}
    </span>
  );
};

/** The dark block every Zaki document ends with. */
export function TotalBlock({
  totals,
  isCurrent = true,
}: {
  totals: { ht: string; tva: string; ttc: string; deposits: string } | undefined;
  isCurrent?: boolean;
}) {
  const t = useT();
  const hasDeposits = totals !== undefined && isPositive(totals.deposits);
  const rows = [
    { label: t('total.ht'), value: totals?.ht },
    { label: t('total.tva'), value: totals?.tva },
    ...(hasDeposits
      ? [
          { label: t('total.ttc'), value: totals.ttc },
          { label: t('total.deposits'), value: totals.deposits },
        ]
      : []),
  ];
  return (
    <>
      <dl className="bg-sheet px-4 py-2">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-4 py-1.5">
            <dt className="text-ink2">{row.label}</dt>
            <dd>
              <Pending value={row.value} isCurrent={isCurrent} className="text-portal-lg" />
            </dd>
          </div>
        ))}
      </dl>
      <div className="bg-carbon-deep px-4 py-3.5 text-sheet">
        <p className="text-label text-carbon-soft">{t(hasDeposits ? 'total.due' : 'total.ttc')}</p>
        <p className="text-portal-total leading-tight font-semibold">
          <Pending value={totals && owed(totals)} isCurrent={isCurrent} />
        </p>
        <p className="text-label text-carbon-soft">{t('total.unit')}</p>
      </div>
    </>
  );
}
