import { Chip, type Tone } from '@zaki/ui';
import type { api } from '@zaki/contracts';
import { useT } from './messages.js';

export const LOTS = '/stock/lots';

/** Whether it may be sold comes first; how soon it must be sold comes after. */
export function LotState({ lot }: { lot: api.Lot }) {
  const t = useT();
  const chip = (tone: Tone, text: string) => <Chip tone={tone}>{text}</Chip>;
  if (lot.status === 'RECALLED') return chip('bad', t('state.RECALLED'));
  if (lot.status === 'BLOCKED') return chip('warn', t('state.BLOCKED'));
  if (lot.alert === 'EXPIRED') return chip('bad', t('state.EXPIRED'));
  if (lot.alert === 'D30') return chip('warn', t('state.soon'));
  return chip('ok', t('state.AVAILABLE'));
}

/** `12 jours`, or since when it is over. */
export function DaysLeft({ lot }: { lot: api.Lot }) {
  const t = useT();
  if (lot.daysLeft === null) return null;
  if (lot.daysLeft === 0) return <b className="font-semibold text-warn">{t('left.today')}</b>;
  if (lot.daysLeft < 0) {
    return <b className="font-semibold text-stamp">{t('left.since', { count: -lot.daysLeft })}</b>;
  }
  return (
    <span className={lot.alert === 'D30' ? 'font-semibold text-warn' : undefined}>
      {t('left.days', { count: lot.daysLeft })}
    </span>
  );
}
