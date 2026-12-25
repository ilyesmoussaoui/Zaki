import {
  Amount,
  Chip,
  DateText,
  EmptyState,
  Figure,
  GoLink,
  Segmented,
  useShortcuts,
  type Column,
} from '@zaki/ui';
import { api, type ResponseOf } from '@zaki/contracts';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useApi, useApiPages } from '../api.js';
import { compare } from '../decimal.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { monthName } from './months.js';
import { useT } from './messages.js';

type Entry = ResponseOf<typeof api.g50.entries>['items'][number];
type Part = 'ALL' | 'INVOICES' | 'AVOIRS';

/** Where the document of an entry opens. */
function hrefOf(entry: Entry): string | undefined {
  switch (entry.source) {
    case 'SALES_DOCUMENT':
      return `/sales/${compare(entry.amount, '0') < 0 || compare(entry.base, '0') < 0 ? 'credit-notes' : 'invoices'}/${entry.sourceId}`;
    case 'PURCHASE_DOCUMENT':
      return `/purchases/invoices/${entry.sourceId}`;
    case 'PAYMENT':
      return `/treasury/payments/${entry.sourceId}`;
    default:
      return undefined;
  }
}

/** The documents behind one figure of the return. */
export function Entries({ month, line }: { month: string; line: string }) {
  const t = useT();
  const pick = useNames();
  const [, navigate] = useLocation();
  const [part, setPart] = useState<Part>('ALL');
  const back = `/fiscal/g50/${month}`;
  const detail = useApi(api.g50.get, { params: { month } });
  const list = useApiPages(api.g50.entries, { params: { month }, query: { line, part } });
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.back'),
      run: () => {
        navigate(back);
      },
    },
  ]);
  const form = detail.data?.lines.find((item) => item.key === line);
  const name = line === 'REFUSED' ? t('entries.refused') : form && pick(form.labelFr, form.labelAr);
  const isSale = line.startsWith('SALES_');
  const columns: Column<Entry>[] = [
    {
      key: 'number',
      header: t('entries.number'),
      share: 1.6,
      cell: (row) => <Figure>{row.documentNumber ?? t(`source.${row.source}`)}</Figure>,
    },
    {
      key: 'date',
      header: t('entries.date'),
      share: 1,
      cell: (row) => <DateText value={row.documentDate ?? row.taxPointDate} />,
    },
    {
      key: 'partner',
      header: t(isSale ? 'entries.client' : 'entries.partner'),
      share: 2.6,
      cell: (row) => row.partnerName && <bdi>{row.partnerName}</bdi>,
    },
    {
      key: 'nif',
      header: t('legal.nif'),
      share: 1.6,
      cell: (row) =>
        row.partnerNif ? (
          <Figure>{row.partnerNif}</Figure>
        ) : (
          row.partnerId && <span className="text-warn">{t('entries.noNif')}</span>
        ),
    },
    ...(line === 'REFUSED'
      ? [
          {
            key: 'reason',
            header: t('entries.reason'),
            share: 2.2,
            cell: (row: Entry) =>
              row.nonDeductibleReason && t(`refused.${row.nonDeductibleReason}`),
          },
        ]
      : []),
    {
      key: 'base',
      header: t('g50.base'),
      figure: true,
      share: 1.4,
      cell: (row) => <Amount value={row.base} />,
    },
    {
      key: 'amount',
      header: t('g50.amount'),
      figure: true,
      share: 1.3,
      cell: (row) => (
        <Amount value={line === 'REFUSED' ? row.amount : row.counted} className="font-semibold" />
      ),
    },
  ];
  // Late entries name the day they belong to, since the page is about another month.
  if (list.items?.some((row) => row.isLate)) {
    columns.splice(2, 0, {
      key: 'late',
      header: t('entries.late'),
      share: 1.1,
      cell: (row) => row.isLate && <Chip tone="warn">{t('entries.lateChip')}</Chip>,
    });
  }
  return (
    <LedgerPage
      title={name ?? ' '}
      hint={
        <>
          <GoLink href={back}>{t('entries.back', { month: monthName(month, t.locale) })}</GoLink>
          {form && form.documents > 0 && (
            <span className="ms-3">{t('g50.documents', { count: form.documents })}</span>
          )}
        </>
      }
      filters={
        isSale && (
          <Segmented<Part>
            label={t('entries.kind')}
            value={part}
            options={(['ALL', 'INVOICES', 'AVOIRS'] as const).map((value) => ({
              value,
              label: t(`entries.${value}`),
            }))}
            onChange={setPart}
          />
        )
      }
    >
      <PagedTable
        pages={list}
        minWidth={960}
        label={name ?? line}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={hrefOf}
        empty={<EmptyState title={t('entries.none')} />}
      />
    </LedgerPage>
  );
}
