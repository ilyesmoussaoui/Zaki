import { Chip, type Tone } from '@zaki/ui';
import type { api } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import { useT } from './messages.js';

const SETTLED: Record<api.SalesDocumentSummary['settlementStatus'], Tone> = {
  UNPAID: 'mute',
  PARTIAL: 'warn',
  PAID: 'ok',
};
const DELIVERED: Record<
  Exclude<api.SalesDocumentSummary['fulfilmentStatus'], 'NOT_APPLICABLE'>,
  Tone
> = { OPEN: 'sel', PARTIAL: 'warn', COMPLETE: 'ok', CLOSED: 'mute' };

/** The one thing worth knowing about a paper in a list. */
export function DocumentStatus({ document }: { document: api.SalesDocumentSummary }) {
  const t = useT();
  if (document.status === 'DRAFT') return <Chip>{t('status.draft')}</Chip>;
  if (document.status === 'DISCARDED') return <Chip>{t('status.discarded')}</Chip>;
  if (document.type === 'FACTURE') {
    if (document.cancellationStatus === 'CANCELLED')
      return <Chip tone="bad">{t('status.cancelled')}</Chip>;
    const late =
      document.settlementStatus !== 'PAID' &&
      document.dueDate !== null &&
      document.dueDate < algiersDate(new Date());
    if (late) return <Chip tone="bad">{t('status.late')}</Chip>;
    return (
      <Chip tone={SETTLED[document.settlementStatus]}>
        {t(`status.${document.settlementStatus}`)}
      </Chip>
    );
  }
  if (document.fulfilmentStatus !== 'NOT_APPLICABLE') {
    return (
      <Chip tone={DELIVERED[document.fulfilmentStatus]}>
        {t(`fulfilment.${document.type === 'BL' ? 'BL' : 'BC'}.${document.fulfilmentStatus}`)}
      </Chip>
    );
  }
  return <Chip tone="ok">{t('status.validated')}</Chip>;
}
