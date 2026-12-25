import { LinkTabs } from '@zaki/ui';
import { useT } from './messages.js';
import { PAYMENTS, SCHEDULE } from './paths.js';

export function PaymentTabs({ current }: { current: string }) {
  const t = useT();
  return (
    <LinkTabs
      label={t('payment.title')}
      current={current}
      items={[
        { href: PAYMENTS, label: t('payment.made') },
        { href: SCHEDULE, label: t('schedule.title') },
      ]}
    />
  );
}
