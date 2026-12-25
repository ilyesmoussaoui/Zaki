import { Chip } from '@zaki/ui';
import { algiersDate } from '@zaki/i18n';
import { useT } from './messages.js';

/** A list is in force today, will be, or was. */
export function InForce({
  from,
  to,
  active,
}: {
  from: string;
  to: string | null;
  active: boolean;
}) {
  const t = useT();
  const today = algiersDate(new Date());
  if (!active) return <Chip>{t('inForce.off')}</Chip>;
  if (from > today) return <Chip tone="sel">{t('inForce.later')}</Chip>;
  if (to !== null && to < today) return <Chip>{t('inForce.over')}</Chip>;
  return <Chip tone="ok">{t('inForce.now')}</Chip>;
}
