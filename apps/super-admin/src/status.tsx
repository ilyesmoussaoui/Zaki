import type { platform } from '@zaki/contracts';
import { Chip, type Tone } from '@zaki/ui';
import type { z } from 'zod';
import { useT } from './messages.js';

export const STATUS_TONE: Record<z.output<typeof platform.tenantStatus>, Tone> = {
  PROSPECT: 'mute',
  TRIAL: 'sel',
  ACTIVE: 'ok',
  PAST_DUE: 'warn',
  SUSPENDED: 'bad',
  ARCHIVED: 'mute',
};

type Renewal = z.output<typeof platform.subscription>['renewal'];

export function RenewalChip({ renewal: { daysLeft, state } }: { renewal: Renewal }) {
  const t = useT();
  const late = daysLeft < 0;
  const text = late
    ? t('renewal.late', { count: -daysLeft })
    : daysLeft === 0
      ? t('renewal.today')
      : t('renewal.in', { count: daysLeft });
  return (
    <Chip tone={state === 'GRACE_EXPIRED' ? 'bad' : state === 'CURRENT' ? 'mute' : 'warn'}>
      {text}
    </Chip>
  );
}
