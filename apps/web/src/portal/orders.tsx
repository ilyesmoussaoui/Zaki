import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import {
  Amount,
  Button,
  Chip,
  Count,
  EmptyState,
  Figure,
  InstantText,
  Segmented,
  useToast,
  type Column,
  type Tone,
} from '@zaki/ui';
import { useState } from 'react';
import { useAction, useApiPages } from '../api.js';
import { compare } from '../decimal.js';
import { useSession } from '../session.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { useT } from './messages.js';

const TONES: Record<Api.ReceivedOrder['state'], Tone> = {
  WAITING: 'sel',
  CONFIRMED: 'ok',
  REFUSED: 'bad',
  CANCELLED: 'mute',
};

/** What clients sent. A row opens the BC, where it is confirmed like any other. */
export function ReceivedOrders() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [isWaiting, setWaiting] = useState(true);
  const [refusing, setRefusing] = useState<Api.ReceivedOrder | null>(null);
  const list = useApiPages(api.receivedOrders.list, {
    query: isWaiting ? { waiting: 'true' } : {},
  });
  const columns: Column<Api.ReceivedOrder>[] = [
    {
      key: 'reference',
      header: t('received.reference'),
      share: 1.5,
      cell: (row) => <Figure className="font-semibold">{row.reference}</Figure>,
    },
    {
      key: 'client',
      header: t('received.client'),
      share: 2.4,
      cell: (row) => (
        <b className="font-semibold">
          <bdi>{name(row.clientName, row.clientNameAr)}</bdi>
        </b>
      ),
    },
    {
      key: 'sentBy',
      header: t('received.sentBy'),
      share: 1.8,
      cell: (row) => (
        <span className="flex flex-wrap items-baseline gap-x-2">
          <bdi>{row.sentBy}</bdi>
          {row.phone && <Figure className="text-label text-ink2">{row.phone}</Figure>}
        </span>
      ),
    },
    {
      key: 'sentAt',
      header: t('received.sentAt'),
      share: 1.5,
      cell: (row) => <InstantText value={row.sentAt} />,
    },
    {
      key: 'lines',
      header: t('received.lines'),
      figure: true,
      share: 0.7,
      cell: (row) => <Count value={row.lineCount} />,
    },
    {
      key: 'total',
      header: t('received.total'),
      figure: true,
      share: 1.6,
      cell: (row) => (
        <span>
          {compare(row.askedTtc, row.totalTtc) !== 0 && (
            <span className="me-2 text-label text-ink2">
              {t('received.asked', { amount: formatAmount(row.askedTtc) })}
            </span>
          )}
          <Amount value={row.totalTtc} />
        </span>
      ),
    },
    {
      key: 'state',
      header: t('received.state'),
      share: 1.5,
      cell: (row) => <Chip tone={TONES[row.state]}>{t(`received.${row.state}`)}</Chip>,
    },
    ...(isWaiting && can(api.salesDocuments.discard)
      ? [
          {
            key: 'refuse',
            pinned: true,
            header: <span className="sr-only">{t('received.refuse')}</span>,
            share: 0.9,
            cell: (row: Api.ReceivedOrder) => (
              <span className="flex justify-end">
                <Button
                  variant="quiet"
                  aria-label={t('received.refuseTitle', { reference: row.reference })}
                  onClick={() => {
                    setRefusing(row);
                  }}
                >
                  {t('received.refuse')}
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <LedgerPage
      title={t('page.portal.orders')}
      hint={t('received.hint')}
      filters={
        <Segmented
          label={t('received.filter')}
          value={isWaiting ? 'waiting' : 'all'}
          options={[
            { value: 'waiting', label: t('received.waiting') },
            { value: 'all', label: t('received.all') },
          ]}
          onChange={(value) => {
            setWaiting(value === 'waiting');
          }}
        />
      }
    >
      <PagedTable
        pages={list}
        label={t('page.portal.orders')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `/sales/orders/${row.id}`}
        minWidth={1080}
        empty={
          <EmptyState title={t(isWaiting ? 'received.none' : 'received.noneAll')}>
            {t('received.noneHint')}
          </EmptyState>
        }
      />
      {refusing && (
        <RefuseDialog
          order={refusing}
          onClose={() => {
            setRefusing(null);
          }}
        />
      )}
    </LedgerPage>
  );
}

function RefuseDialog({ order, onClose }: { order: Api.ReceivedOrder; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const refuse = useAction(api.salesDocuments.discard, {
    refresh: [
      api.receivedOrders.list,
      api.receivedOrders.count,
      api.salesDocuments.list,
      api.salesDocuments.get,
    ],
    onDone: () => {
      onClose();
      toast(t('received.refused'));
    },
  });
  return (
    <ReasonDialog
      danger
      title={t('received.refuseTitle', { reference: order.reference })}
      confirm={t('received.refuse')}
      hint={t('received.reasonHint')}
      busy={refuse.isPending}
      error={refuse.error}
      onConfirm={(reason) => {
        refuse.mutate({ params: { id: order.id }, body: { version: order.version, reason } });
      }}
      onClose={onClose}
    />
  );
}
