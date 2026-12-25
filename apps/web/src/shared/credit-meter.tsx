import { Amount, cx, Line, Meter } from '@zaki/ui';
import { isNegative, share, subtract } from '../decimal.js';
import { useT } from '../messages.js';

/** What a client owes against the ceiling, and what is left of it. */
export function CreditMeter({ limit, used }: { limit: string | null; used: string }) {
  const t = useT();
  if (limit === null) {
    return (
      <Line label={t('credit.used')} note={t('credit.unlimited')}>
        <Amount value={used} />
      </Line>
    );
  }
  const available = subtract(limit, used);
  const over = isNegative(available);
  return (
    <>
      <Line label={t(over ? 'credit.over' : 'credit.available')} strong>
        <span className={cx(over && 'text-stamp')}>
          <Amount value={available} />
        </span>
      </Line>
      <div className="mt-1.5 mb-2 [&>div]:h-3">
        <Meter used={share(used, limit)} limit={100} label={t('credit.used')} />
      </div>
      <p className="flex flex-wrap justify-between gap-x-3 text-[13px]">
        <span>
          {t('credit.used')} <Amount value={used} />
        </span>
        <span>
          {t('credit.limit')} <Amount value={limit} />
        </span>
      </p>
    </>
  );
}
