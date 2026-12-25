import type { api as Api } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import { Chip, type Tone } from '@zaki/ui';
import { useT } from './messages.js';

export type Status = Api.Product['status'];
const TONES: Record<Status, Tone> = { ACTIVE: 'ok', BLOCKED: 'bad', ARCHIVED: 'mute' };

export function ProductStatus({ status }: { status: Status }) {
  const t = useT();
  return <Chip tone={TONES[status]}>{t(`product.${status}`)}</Chip>;
}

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
