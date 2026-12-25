import { cx, LinkTabs, type Tone } from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { share } from '../decimal.js';
import { useSession } from '../session.js';
import { useT } from './messages.js';
import { COMMISSIONS, PLANS } from './month-nav.js';

export const TONES: Record<Api.CommissionRow['state'], Tone> = {
  OPEN: 'sel',
  TO_PAY: 'warn',
  NOTHING_DUE: 'mute',
  PAID: 'ok',
};

/** The month and its plans are the two pages of one subject. */
export function CommissionTabs({ current }: { current: 'month' | 'plans' }) {
  const t = useT();
  const { can } = useSession();
  if (!can(api.commissionPlans.list)) return null;
  return (
    <LinkTabs
      label={t('page.sales.commissions')}
      current={current === 'month' ? COMMISSIONS : PLANS}
      items={[
        { href: COMMISSIONS, label: t('month.tab') },
        { href: PLANS, label: t('month.plans') },
      ]}
    />
  );
}

/** How far a target is, as a bar and in words. */
export function Target({ done, target }: { done: string; target: string }) {
  const percent = Math.max(0, Math.round(share(done, target)));
  return (
    <span className="flex items-center gap-2" title={formatAmount(target)}>
      <span className="h-[6px] min-w-8 flex-1 bg-rule2">
        <span
          className={cx('block h-full', percent >= 100 ? 'bg-ok' : 'bg-carbon')}
          style={{ inlineSize: `${Math.min(100, percent)}%` }}
        />
      </span>
      <span className="figure w-11 shrink-0 text-label">{percent} %</span>
    </span>
  );
}
