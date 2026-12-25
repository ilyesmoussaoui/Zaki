import {
  Amount,
  DateText,
  EmptyState,
  Figure,
  Lanes,
  Quantity,
  SearchField,
  Segmented,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useDeferredValue, useState } from 'react';
import { useRoute } from 'wouter';
import { useApi, useApiPages } from '../api.js';
import { isZero } from '../decimal.js';
import { FilterSelect, LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { useWarehouses } from '../stock/use-warehouses.js';
import { LotFile } from './file.js';
import { useT } from './messages.js';
import { DaysLeft, LOTS, LotState } from './parts.js';

export function Lots() {
  const [, params] = useRoute(`${LOTS}/:id`);
  return params ? <LotFile key={params.id} id={params.id} /> : <LotList />;
}

type Alert = 'all' | Api.ExpiryAlert;
type Show = 'stock' | 'all';

/** What expires first is on top, and the lanes say how much money is about to be lost. */
function LotList() {
  const t = useT();
  const name = useNames();
  const [typed, setTyped] = useState('');
  const [alert, setAlert] = useState<Alert>('all');
  const [show, setShow] = useState<Show>('stock');
  const [warehouseId, setWarehouseId] = useState('');
  const q = useDeferredValue(typed.trim());
  const warehouses = useWarehouses();
  const depot = warehouseId ? { warehouseId } : {};
  const expiring = useApi(api.lots.expiring, { query: depot });
  const list = useApiPages(api.lots.list, {
    query: {
      show: alert === 'all' ? show : 'stock',
      ...(q ? { q } : {}),
      ...(alert === 'all' ? {} : { alert }),
      ...depot,
    },
  });
  const costs = list.items?.some(({ value }) => value !== null) ?? false;
  const held = (row: Api.Lot) =>
    warehouseId
      ? (row.warehouses.find((item) => item.warehouseId === warehouseId)?.onHand ?? '0')
      : row.onHand;
  const columns: Column<Api.Lot>[] = [
    {
      key: 'lot',
      header: t('field.lot'),
      share: 1.3,
      cell: (row) => <Figure>{row.lotNumber}</Figure>,
    },
    {
      key: 'name',
      header: t('column.name'),
      share: 3,
      cell: (row) => <bdi>{name(row.nameFr, row.nameAr)}</bdi>,
    },
    {
      key: 'expiry',
      header: t('field.expiry'),
      share: 1.2,
      cell: (row) =>
        row.expiryDate ? (
          <DateText value={row.expiryDate} />
        ) : (
          <span className="text-ink3">{t('field.noDate')}</span>
        ),
    },
    { key: 'left', header: t('field.left'), share: 1.3, cell: (row) => <DaysLeft lot={row} /> },
    {
      key: 'state',
      header: t('field.state'),
      share: 1.1,
      cell: (row) => <LotState lot={row} />,
    },
    {
      key: 'onHand',
      header: t('field.onHand'),
      share: 1,
      figure: true,
      cell: (row) => (
        <Quantity value={held(row)} className={isZero(held(row)) ? 'text-ink3' : 'font-semibold'} />
      ),
    },
    // The value is that of the whole lot: next to one depot's figure it would mislead.
    ...(costs && !warehouseId
      ? [
          {
            key: 'value',
            header: t('field.value'),
            share: 1.3,
            figure: true,
            cell: (row: Api.Lot) => row.value && <Amount value={row.value} />,
          },
        ]
      : []),
  ];
  return (
    <LedgerPage
      title={t('page.stock.lots')}
      hint={t('list.hint')}
      filters={
        <>
          <SearchField label={t('list.search')} value={typed} onChange={setTyped} />
          {alert === 'all' && (
            <Segmented<Show>
              label={t('list.show')}
              value={show}
              options={[
                { value: 'stock', label: t('list.stock') },
                { value: 'all', label: t('list.gone') },
              ]}
              onChange={setShow}
            />
          )}
          {warehouses.length > 1 && (
            <FilterSelect
              label={t('column.warehouse')}
              value={warehouseId}
              options={[
                { value: '', label: t('list.depots') },
                ...warehouses.map((item) => ({
                  value: item.id,
                  label: name(item.name, item.nameAr),
                })),
              ]}
              onChange={setWarehouseId}
            />
          )}
        </>
      }
    >
      <div className="mb-4">
        <Lanes<Alert>
          label={t('field.expiry')}
          value={alert}
          onChange={setAlert}
          lanes={[
            { key: 'all', label: t('alert.all') },
            ...(expiring.data?.alerts.map((item) => ({
              key: item.alert,
              label: t(`alert.${item.alert}`),
              count: item.lots,
              ...(item.value === null ? {} : { amount: formatAmount(item.value) }),
              ...(item.alert === 'EXPIRED' && item.lots > 0 ? { tone: 'bad' as const } : {}),
            })) ?? []),
          ]}
        />
      </div>
      <PagedTable
        pages={list}
        minWidth={900}
        label={t('page.stock.lots')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${LOTS}/${row.id}`}
        empty={<EmptyState title={t('list.empty')}>{t('list.emptyHint')}</EmptyState>}
      />
    </LedgerPage>
  );
}
