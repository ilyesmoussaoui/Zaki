import {
  Amount,
  Button,
  Chip,
  DateText,
  EmptyState,
  Figure,
  GoLink,
  Quantity,
  useToast,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useState } from 'react';
import { useAction, useApiPages } from '../api.js';
import { isNegative, isPositive } from '../decimal.js';
import { useSession } from '../session.js';
import { PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { useT } from './messages.js';
import { DEPOSITS, MOVED, sizeOf } from './parts.js';

/** What went out and what came home. Of one partner, or of everybody. */
export function Movements({
  partnerId,
  q = '',
  from,
  to,
}: {
  partnerId?: string;
  q?: string;
  from?: string | undefined;
  to?: string | undefined;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { can } = useSession();
  const [undoing, setUndoing] = useState<Api.DepositMovement | null>(null);
  const list = useApiPages(api.packagingDeposits.movements, {
    query: {
      ...(partnerId ? { partnerId } : {}),
      ...(q ? { q } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    },
  });
  const close = () => {
    setUndoing(null);
  };
  const reverse = useAction(api.packagingDeposits.reverse, {
    refresh: MOVED,
    onDone: () => {
      close();
      toast(t('move.undone'));
    },
  });
  // A document is undone by its own avoir, never from here.
  const mayUndo = (row: Api.DepositMovement) =>
    can(api.packagingDeposits.reverse) &&
    row.salesDocumentId === null &&
    row.purchaseDocumentId === null &&
    row.reversesId === null &&
    row.reversedById === null;
  const columns: Column<Api.DepositMovement>[] = [
    {
      key: 'date',
      header: t('move.date'),
      share: 1,
      cell: (row) => <DateText value={row.date} />,
    },
    ...(partnerId
      ? []
      : [
          {
            key: 'partner',
            header: t('list.partner'),
            share: 2.3,
            cell: (row: Api.DepositMovement) => (
              <GoLink href={`${DEPOSITS}/${row.partnerId}`}>
                <bdi>{row.partnerName}</bdi>
              </GoLink>
            ),
          },
        ]),
    {
      key: 'flow',
      header: t('move.what'),
      share: 1.9,
      cell: (row) => t(`flow.${row.flow}`),
    },
    {
      key: 'kind',
      header: t('record.packaging'),
      share: 1.5,
      cell: (row) => name(row.nameFr, row.nameAr),
    },
    {
      key: 'paper',
      header: t('move.paper'),
      share: 1.9,
      cell: (row) =>
        row.reference ? <Figure>{row.reference}</Figure> : row.note && <bdi>{row.note}</bdi>,
    },
    {
      key: 'out',
      header: t('move.out'),
      share: 0.8,
      figure: true,
      cell: (row) => isPositive(row.quantity) && <Quantity value={row.quantity} />,
    },
    {
      key: 'in',
      header: t('move.in'),
      share: 0.8,
      figure: true,
      cell: (row) =>
        isNegative(row.quantity) && <Quantity value={sizeOf(row.quantity)} className="text-ok" />,
    },
    {
      key: 'amount',
      header: t('list.deposit'),
      share: 1.1,
      figure: true,
      cell: (row) => <Amount value={sizeOf(row.amount)} />,
    },
    {
      key: 'undo',
      header: '',
      share: 1,
      pinned: true,
      cell: (row) =>
        row.reversedById !== null ? (
          <Chip>{t('move.reversed')}</Chip>
        ) : (
          mayUndo(row) && (
            <Button
              variant="quiet"
              onClick={() => {
                reverse.reset();
                setUndoing(row);
              }}
            >
              {t('move.reverse')}
            </Button>
          )
        ),
    },
  ];
  return (
    <>
      <PagedTable
        pages={list}
        minWidth={partnerId ? 860 : 1040}
        label={t('view.movements')}
        columns={columns}
        rowKey={(row) => row.id}
        empty={<EmptyState title={t('none.movements')} />}
      />
      {undoing && (
        <ReasonDialog
          danger
          title={t('move.reverse')}
          confirm={t('move.reverse')}
          error={reverse.error}
          busy={reverse.isPending}
          onConfirm={(reason) => {
            reverse.mutate({ params: { id: undoing.id }, body: { reason } });
          }}
          onClose={close}
        >
          <p>
            <b className="font-semibold">
              {t(`flow.${undoing.flow}`)}, <Quantity value={sizeOf(undoing.quantity)} />{' '}
              {name(undoing.nameFr, undoing.nameAr)}
            </b>
          </p>
          <p>{t('move.reverseText')}</p>
        </ReasonDialog>
      )}
    </>
  );
}
