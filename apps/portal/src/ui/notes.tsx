import { formatAmount } from '@zaki/i18n';
import { useMe } from '../me.js';
import { useT } from '../messages.js';

/** The smallest order this wholesaler takes, or what is missing before it. */
export function MinimumNote({ missing }: { missing?: string }) {
  const t = useT();
  const { minimumHt } = useMe().ordering;
  if (missing !== undefined) {
    return (
      <p role="status" className="mb-3 font-medium text-warn">
        {t('cart.missing', { amount: formatAmount(missing) })}
      </p>
    );
  }
  if (minimumHt === null) return null;
  return (
    <p className="mt-3 text-label text-ink2">
      {t('cart.minimum', { amount: formatAmount(minimumHt) })}
    </p>
  );
}
