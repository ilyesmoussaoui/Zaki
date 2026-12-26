import { Box, Button, ErrorNotice, Figure, GoLink, useToast } from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useState } from 'react';
import { useAction, useApi } from '../api.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { AFTER_ENTRY } from './after-entry.js';
import { useT } from './messages.js';
import { entryHref } from './paths.js';
import { useMonthNames } from './range.js';

const SHOWN = 5;

export const useUninvoiced = (periodId: string | undefined) =>
  useApi(
    api.uninvoicedSales.get,
    { params: { id: periodId ?? '' } },
    { enabled: periodId !== undefined },
  );

export const isToAccept = (proposal: Api.UninvoicedProposal | undefined): boolean =>
  proposal?.state === 'PROPOSED' || proposal?.state === 'CHANGED';

/** Sales delivered and not invoiced at the end of the month: an entry to accept, or accepted. */
export function UninvoicedBox({ period }: { period: Api.AccountingPeriod }) {
  const t = useT();
  const toast = useToast();
  const month = useMonthNames();
  const { can } = useSession();
  const [asking, setAsking] = useState(false);
  const { data, error, refetch } = useUninvoiced(period.id);
  const accept = useAction(api.uninvoicedSales.accept, {
    refresh: [...AFTER_ENTRY, api.uninvoicedSales.get],
    onDone: () => {
      setAsking(false);
      toast(t('uninvoiced.done', { month: month(period.startsOn) }));
    },
  });
  if (error) {
    return (
      <Box title={t('uninvoiced.title')}>
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </Box>
    );
  }
  if (!data || data.state === 'NONE') return null;
  const waits = isToAccept(data);
  const others = data.clients.slice(SHOWN);
  return (
    <Box title={t('uninvoiced.title')}>
      <p className="mb-2 text-label text-ink2">
        {t(`uninvoiced.${data.state}`, { month: month(period.startsOn) })}
      </p>
      <ul>
        {data.clients.slice(0, SHOWN).map((client) => (
          <li key={client.id} className="border-b border-rule2 py-1.5">
            <span className="flex items-baseline justify-between gap-3">
              <bdi className="min-w-0 truncate">{client.name}</bdi>
              <Figure>{formatAmount(client.ttc)}</Figure>
            </span>
            <span className="block truncate text-label text-ink2">
              {client.deliveries.map(({ number }, i) => (
                <span key={number}>
                  {i > 0 && ' · '}
                  <Figure>{number}</Figure>
                </span>
              ))}
            </span>
          </li>
        ))}
        {others.length > 0 && (
          <li className="border-b border-rule2 py-1.5 text-ink2">
            {t('uninvoiced.others', { count: others.length })}
          </li>
        )}
        <li className="flex items-baseline justify-between gap-3 py-1.5 font-semibold">
          {t('uninvoiced.total')}
          <Figure>{formatAmount(data.total.ttc)}</Figure>
        </li>
      </ul>
      {data.entries.map(({ id, number }) => (
        <p key={id} className="mt-1">
          <GoLink href={entryHref(id)}>
            <Figure>{number}</Figure>
          </GoLink>
        </p>
      ))}
      {waits && period.status !== 'OPEN' && (
        <p className="mt-1 text-label text-warn">
          {t(period.status === 'CLOSED' ? 'uninvoiced.reopen' : 'uninvoiced.locked')}
        </p>
      )}
      {waits && period.status === 'OPEN' && can(api.uninvoicedSales.accept) && (
        <Button
          className="mt-2"
          onClick={() => {
            setAsking(true);
          }}
        >
          {t('uninvoiced.accept')}
        </Button>
      )}
      {asking && (
        <ConfirmDialog
          title={t('uninvoiced.ask', { month: month(period.startsOn) })}
          confirm={t('uninvoiced.accept')}
          busy={accept.isPending}
          error={accept.error}
          onConfirm={() => {
            accept.mutate({ params: { id: period.id }, body: { toPost: data.toPost } });
          }}
          onClose={() => {
            accept.reset();
            setAsking(false);
          }}
        >
          <p>{t('uninvoiced.text', { amount: formatAmount(data.toPost) })}</p>
          <p className="mt-2 text-ink2">{t('uninvoiced.undone')}</p>
        </ConfirmDialog>
      )}
    </Box>
  );
}
