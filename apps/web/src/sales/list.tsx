import {
  Amount,
  Button,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  Notice,
  SearchField,
  Segmented,
  SelectField,
  useLocale,
  useShortcuts,
  type Column,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import { useDeferredValue, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi, useApiPages } from '../api.js';
import { isPositive } from '../decimal.js';
import { useSession } from '../session.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useNames } from '../shared/names.js';
import { hrefOf, KINDS, type DocumentType } from './documents.js';
import { useT } from './messages.js';
import { DocumentStatus } from './status.js';
import { leftOf, type Summary } from './view.js';

type Query = NonNullable<Parameters<typeof useListQuery>[0]>;
const useListQuery = (query: {
  type: DocumentType;
  q?: string;
  status?: 'DRAFT' | 'VALIDATED';
  settlement?: 'UNPAID' | 'PARTIAL' | 'PAID';
  fulfilment?: 'OPEN' | 'PARTIAL' | 'COMPLETE';
  overdue?: 'true';
  from?: string;
  to?: string;
}) => useApiPages(api.salesDocuments.list, { query });

type Filter =
  'all' | 'draft' | 'validated' | 'unpaid' | 'partial' | 'late' | 'paid' | 'open' | 'part' | 'done';
const FILTER: Record<Filter, Partial<Query>> = {
  all: {},
  draft: { status: 'DRAFT' },
  validated: { status: 'VALIDATED' },
  unpaid: { settlement: 'UNPAID' },
  partial: { settlement: 'PARTIAL' },
  late: { overdue: 'true' },
  paid: { settlement: 'PAID' },
  open: { status: 'VALIDATED', fulfilment: 'OPEN' },
  part: { status: 'VALIDATED', fulfilment: 'PARTIAL' },
  done: { status: 'VALIDATED', fulfilment: 'COMPLETE' },
};
const FILTERS: Record<DocumentType, readonly Filter[]> = {
  DEVIS: ['all', 'draft', 'validated'],
  BC: ['all', 'draft', 'open', 'part', 'done'],
  BL: ['all', 'draft', 'open', 'part', 'done'],
  FACTURE: ['all', 'draft', 'unpaid', 'partial', 'late', 'paid'],
  AVOIR: ['all', 'draft', 'validated'],
};

/** `YYYY-MM` of the month `back` months before the one of `today`. */
export function monthBefore(today: string, back: number): string {
  const date = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - back);
  return date.toISOString().slice(0, 7);
}
const endOf = (month: string): string => {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
};

type Period = 'any' | 'today' | 'month' | 'last';
function periodOf(period: Period, today: string): { from?: string; to?: string } {
  if (period === 'today') return { from: today, to: today };
  if (period === 'month') return { from: `${today.slice(0, 7)}-01` };
  if (period === 'last') {
    const month = monthBefore(today, 1);
    return { from: `${month}-01`, to: endOf(month) };
  }
  return {};
}

export function DocumentList({ type }: { type: DocumentType }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [period, setPeriod] = useState<Period>('any');
  const [recap, setRecap] = useState(false);
  const q = useDeferredValue(typed.trim());
  const today = algiersDate(new Date());
  const list = useListQuery({
    type,
    ...FILTER[filter],
    ...periodOf(period, today),
    ...(q ? { q } : {}),
  });
  const mayCreate = can(api.salesDocuments.create);
  const mayRecap = type === 'BL' && can(api.salesDocuments.recap);
  const createNew = () => {
    // An avoir starts from the invoice it corrects.
    navigate(type === 'AVOIR' ? KINDS.FACTURE.path : `${KINDS[type].path}/new`);
  };
  useShortcuts(
    mayRecap
      ? [
          {
            combo: 'F8',
            label: t('recap.title'),
            run: () => {
              setRecap(true);
            },
          },
        ]
      : [],
  );

  const columns: Column<Summary>[] = [
    {
      key: 'number',
      header: t('list.number'),
      share: 1.5,
      cell: (row) => <Figure>{row.number ?? row.draftRef}</Figure>,
    },
    {
      key: 'date',
      header: t('head.date'),
      share: 1,
      cell: (row) => <DateText value={row.issueDate} />,
    },
    {
      key: 'client',
      header: t('key.client'),
      share: 3,
      cell: (row) => <bdi>{name(row.clientName, row.clientNameAr)}</bdi>,
    },
    ...(type === 'FACTURE'
      ? [
          {
            key: 'due',
            header: t('head.due'),
            share: 1,
            cell: (row: Summary) => row.dueDate && <DateText value={row.dueDate} />,
          },
        ]
      : []),
    {
      key: 'status',
      header: t('list.status'),
      share: 1.4,
      cell: (row) => <DocumentStatus document={row} />,
    },
    {
      key: 'total',
      header: t('total.ttc'),
      figure: true,
      share: 1.4,
      cell: (row) => <Amount value={row.totalTtc} />,
    },
    ...(type === 'FACTURE'
      ? [
          {
            key: 'left',
            header: t('settlement.left'),
            figure: true,
            share: 1.4,
            cell: (row: Summary) =>
              row.status === 'VALIDATED' &&
              isPositive(leftOf(row)) && <Amount value={leftOf(row)} className="font-semibold" />,
          },
        ]
      : []),
  ];
  return (
    <div className="flex-1 bg-sheet px-6 pt-5 pb-8">
      <h1 className="text-title">{t(`list.${type}`)}</h1>
      <div className="mt-4 mb-4 flex flex-wrap items-center gap-3">
        <SearchField label={t('list.search')} value={typed} onChange={setTyped} />
        <Segmented
          label={t('list.status')}
          value={filter}
          options={FILTERS[type].map((value) => ({ value, label: t(`filter.${value}`) }))}
          onChange={setFilter}
        />
        <select
          aria-label={t('period.label')}
          className="h-(--control) rounded-paper border border-ink3 bg-sheet px-2.5"
          value={period}
          onChange={(event) => {
            setPeriod(event.target.value as Period);
          }}
        >
          {(['any', 'today', 'month', 'last'] as const).map((value) => (
            <option key={value} value={value}>
              {t(`period.${value}`)}
            </option>
          ))}
        </select>
      </div>
      {list.error ? (
        <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <DataTable
          minWidth={820}
          label={t(`list.${type}`)}
          columns={columns}
          rows={list.items}
          rowKey={(row) => row.id}
          rowHref={hrefOf}
          loading={list.isFetching}
          empty={<EmptyState title={t('list.none')}>{t(`list.none.${type}`)}</EmptyState>}
        />
      )}
      {list.hasNextPage && (
        <Button
          className="mt-4"
          busy={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('action.loadMore')}
        </Button>
      )}
      {mayCreate && (
        <PrimaryAction combo="F3" onRun={createNew}>
          {t(`new.${type}`)}
        </PrimaryAction>
      )}
      {recap && (
        <RecapDialog
          onClose={() => {
            setRecap(false);
          }}
        />
      )}
    </div>
  );
}

/** One invoice for all the deliveries a regular client took in a month that has ended. */
function RecapDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const name = useNames();
  const { locale } = useLocale();
  const [, navigate] = useLocation();
  const today = algiersDate(new Date());
  const months = [1, 2, 3, 4, 5, 6].map((back) => monthBefore(today, back));
  const [month, setMonth] = useState(months[0] ?? '');
  const candidates = useApi(api.salesDocuments.recapCandidates, { query: { month } });
  const make = useAction(api.salesDocuments.recap, {
    refresh: [api.salesDocuments.list, api.salesDocuments.recapCandidates],
    onDone: (document) => {
      navigate(hrefOf(document));
    },
  });
  const monthName = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-DZ-u-nu-latn' : 'fr-FR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const error = make.error ?? candidates.error;
  return (
    <Dialog
      wide
      title={t('recap.title')}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t('action.close')}</Button>}
    >
      <p className="text-ink2">{t('recap.hint')}</p>
      <SelectField
        className="max-w-[260px]"
        label={t('recap.month')}
        value={month}
        options={months.map((value) => ({
          value,
          label: monthName.format(new Date(`${value}-01T00:00:00Z`)),
        }))}
        onChange={setMonth}
      />
      {error && <ErrorNotice error={error} />}
      {candidates.data?.items.length === 0 && <Notice tone="info">{t('recap.none')}</Notice>}
      <ul className="border-t border-rule2">
        {candidates.data?.items.map((item) => (
          <li
            key={item.clientId}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-rule2 py-2.5"
          >
            <span className="min-w-0">
              <b className="font-semibold">
                <bdi>{name(item.clientName, item.clientNameAr)}</bdi>
              </b>
              <span className="block text-label text-ink2">
                {t('recap.count', { count: item.deliveries.length })}
                {!item.isRegular && <> · {t('recap.notRegular')}</>}
              </span>
            </span>
            <span className="flex items-center gap-4">
              <Amount value={item.totalTtc} className="text-figure" />
              {item.isRegular && (
                <Button
                  busy={make.isPending}
                  onClick={() => {
                    make.mutate({ body: { clientId: item.clientId, month } });
                  }}
                >
                  {t('recap.make')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
