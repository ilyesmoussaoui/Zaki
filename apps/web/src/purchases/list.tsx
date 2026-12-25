import {
  Amount,
  Button,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  SearchField,
  Segmented,
  SelectField,
  useShortcuts,
  type Column,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import { useDeferredValue, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApiPages } from '../api.js';
import { isPositive, subtract, sum } from '../decimal.js';
import { useSession } from '../session.js';
import { useAllPages } from '../shared/all-pages.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { periodOf, PeriodSelect, type Period } from '../shared/period.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { hrefOf, KINDS, type PurchaseSummary, type PurchaseType } from './documents.js';
import { useT } from './messages.js';
import { PurchaseStatus } from './parts.js';

export type ListKind = 'BON_COMMANDE' | 'BON_RECEPTION' | 'FACTURE_FOURNISSEUR';
type Filter = 'all' | 'draft' | 'open' | 'credits';

export function PurchaseList({ kind }: { kind: ListKind }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [period, setPeriod] = useState<Period>('any');
  const [grouping, setGrouping] = useState(false);
  const q = useDeferredValue(typed.trim());
  const type: PurchaseType = filter === 'credits' ? 'AVOIR_FOURNISSEUR' : kind;
  const list = useApiPages(api.purchaseDocuments.list, {
    query: {
      type,
      ...(filter === 'draft' ? { status: 'DRAFT' as const } : {}),
      ...(filter === 'open' ? { open: 'true' as const } : {}),
      ...periodOf(period, algiersDate(new Date())),
      ...(q ? { q } : {}),
    },
  });
  const mayGroup = kind === 'BON_RECEPTION' && can(api.purchaseDocuments.convert);
  useShortcuts(
    mayGroup
      ? [
          {
            combo: 'F8',
            label: t('group.title'),
            run: () => {
              setGrouping(true);
            },
          },
        ]
      : [],
  );
  const invoices = type === 'FACTURE_FOURNISSEUR';
  const columns: Column<PurchaseSummary>[] = [
    {
      key: 'number',
      header: t('list.number'),
      share: 1.7,
      cell: (row) => (row.number ? <Figure>{row.number}</Figure> : t('status.DRAFT')),
    },
    {
      key: 'date',
      header: t('head.date'),
      share: 1.2,
      cell: (row) => <DateText value={row.issueDate} />,
    },
    {
      key: 'supplier',
      header: t('supplier.key'),
      share: 2.5,
      cell: (row) => <bdi>{name(row.supplierName, row.supplierNameAr)}</bdi>,
    },
    kind === 'BON_COMMANDE'
      ? {
          key: 'expected',
          header: t('head.expectedOn'),
          share: 1.2,
          cell: (row) => row.expectedOn && <DateText value={row.expectedOn} />,
        }
      : {
          key: 'reference',
          header: t('head.supplierNumber'),
          share: 1.4,
          cell: (row) => row.supplierNumber && <Figure>{row.supplierNumber}</Figure>,
        },
    {
      key: 'status',
      header: t('list.state'),
      share: 1.4,
      cell: (row) => <PurchaseStatus document={row} />,
    },
    {
      key: 'total',
      header: t('total.ttc'),
      share: 1.4,
      figure: true,
      cell: (row) => <Amount value={row.totalTtc} />,
    },
    ...(invoices
      ? [
          {
            key: 'left',
            header: t('settlement.left'),
            share: 1.4,
            figure: true,
            cell: (row: PurchaseSummary) => {
              const left = subtract(row.netPayable, row.settledAmount);
              return (
                row.status === 'VALIDATED' &&
                isPositive(left) && <Amount value={left} className="font-semibold" />
              );
            },
          },
        ]
      : []),
  ];
  const filters: readonly Filter[] =
    kind === 'FACTURE_FOURNISSEUR' ? ['all', 'draft', 'open', 'credits'] : ['all', 'draft', 'open'];
  return (
    <LedgerPage
      title={t(`list.${kind}`)}
      filters={
        <>
          <SearchField label={t('list.search')} value={typed} onChange={setTyped} />
          <Segmented<Filter>
            label={t('list.state')}
            value={filter}
            options={filters.map((value) => ({
              value,
              label: value === 'open' ? t(`filter.open.${kind}`) : t(`filter.${value}`),
            }))}
            onChange={setFilter}
          />
          <PeriodSelect value={period} onChange={setPeriod} />
        </>
      }
    >
      <PagedTable
        pages={list}
        minWidth={940}
        label={t(`list.${kind}`)}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={hrefOf}
        empty={<EmptyState title={t('list.none')}>{t(`list.none.${kind}`)}</EmptyState>}
      />
      {can(api.purchaseDocuments.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${KINDS[type].path}/new${filter === 'credits' ? '?credit' : ''}`);
          }}
        >
          {t(`new.${type}`)}
        </PrimaryAction>
      )}
      {grouping && (
        <GroupDialog
          onClose={() => {
            setGrouping(false);
          }}
        />
      )}
    </LedgerPage>
  );
}

/** One invoice for all that a supplier delivered since the last one. */
function GroupDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const name = useNames();
  const [, navigate] = useLocation();
  const [chosen, setChosen] = useState('');
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const receipts = useAllPages(api.purchaseDocuments.list, {
    query: { type: 'BON_RECEPTION', open: 'true' },
  });
  const suppliers = [
    ...new Map(
      receipts.data?.map((item) => [item.supplierId, name(item.supplierName, item.supplierNameAr)]),
    ),
  ];
  const supplierId = chosen || (suppliers[0]?.[0] ?? '');
  const mine = receipts.data?.filter((item) => item.supplierId === supplierId) ?? [];
  const taken = mine.filter(({ id }) => !left.has(id));
  const make = useAction(api.purchaseDocuments.convert, {
    refresh: [api.purchaseDocuments.list],
    onDone: (invoice) => {
      navigate(hrefOf(invoice));
    },
  });
  return (
    <Dialog
      title={t('group.title')}
      onClose={onClose}
      onSubmit={() => {
        if (taken.length > 0)
          make.mutate({
            body: { sourceIds: taken.map(({ id }) => id), to: 'FACTURE_FOURNISSEUR' },
          });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          {taken.length > 0 && (
            <Button type="submit" variant="primary" busy={make.isPending}>
              {t('group.make')}
            </Button>
          )}
        </>
      }
    >
      {(receipts.error ?? make.error) && <ErrorNotice error={receipts.error ?? make.error} />}
      {receipts.data && suppliers.length === 0 && <p>{t('group.none')}</p>}
      {suppliers.length > 0 && (
        <>
          <SelectField
            label={t('supplier.key')}
            value={supplierId}
            options={suppliers.map(([value, label]) => ({ value, label }))}
            onChange={setChosen}
          />
          <ul className="max-h-[280px] overflow-y-auto border-y border-rule">
            {mine.map((item) => (
              <li key={item.id} className="border-b border-rule2 last:border-b-0">
                <label className="flex cursor-pointer items-center gap-3 py-2">
                  <input
                    type="checkbox"
                    className="size-[18px] accent-carbon"
                    checked={!left.has(item.id)}
                    onChange={() => {
                      const next = new Set(left);
                      if (!next.delete(item.id)) next.add(item.id);
                      setLeft(next);
                    }}
                  />
                  <Figure>{item.number}</Figure>
                  <DateText value={item.issueDate} />
                  <Amount value={item.netPayable} className="ms-auto" />
                </label>
              </li>
            ))}
          </ul>
          <p className="flex justify-between font-semibold">
            {t('net.title')}
            <Amount value={sum(taken.map(({ netPayable }) => netPayable))} />
          </p>
        </>
      )}
    </Dialog>
  );
}
