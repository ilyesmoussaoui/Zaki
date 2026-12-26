import {
  Amount,
  Box,
  CheckField,
  cx,
  DataTable,
  DateField,
  DateText,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  Lanes,
  Line,
  LoadingLine,
  NetPanel,
  useShortcuts,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type api as Api, type ResponseOf } from '@zaki/contracts';
import { algiersDate, formatAmount } from '@zaki/i18n';
import { useInfiniteQuery } from '@tanstack/react-query';
import { keyOf } from '@zaki/ui/data';
import { useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { call, useApi } from '../api.js';
import { isNegative, isPositive, isZero } from '../decimal.js';
import { hrefOf } from '../sales/documents.js';
import { useSession } from '../session.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { DIRECTORY } from './draft.js';
import { PrintAction } from '../shared/printing.js';
import { useT } from './messages.js';

const STATEMENTS = '/clients/statements';

export function Statements() {
  const [, params] = useRoute(`${STATEMENTS}/:id`);
  return params ? <ClientStatement key={params.id} id={params.id} /> : <AgedBalance />;
}

type Aged = ResponseOf<typeof api.receivables.aging>['items'][number];
type Bucket = Exclude<keyof Api.DebtBuckets, 'total'>;
const LATE = ['d0to30', 'd31to60', 'd61to90', 'over90'] as const satisfies readonly Bucket[];

/** Who owes what, and since when. */
function AgedBalance() {
  const t = useT();
  const name = useNames();
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const query = { onlyOverdue: onlyOverdue ? ('true' as const) : ('false' as const) };
  const pages = useInfiniteQuery({
    queryKey: [...keyOf(api.receivables.aging, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) =>
      call(
        api.receivables.aging,
        { query: { ...query, ...(pageParam ? { cursor: pageParam } : {}) } },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const totals = pages.data?.pages[0]?.totals;
  const bucket = (key: Bucket, share = 1.15): Column<Aged> => ({
    key,
    header: t(`aging.short.${key}`),
    figure: true,
    share,
    cell: ({ buckets }) =>
      isZero(buckets[key]) ? (
        <span className="text-ink3">–</span>
      ) : (
        <Amount
          value={buckets[key]}
          className={cx(
            key === 'totalDue' && 'font-semibold',
            (key === 'd61to90' || key === 'over90') && 'text-stamp',
          )}
        />
      ),
  });
  const columns: Column<Aged>[] = [
    {
      key: 'client',
      header: t('field.legalName'),
      share: 2.7,
      cell: (row) => <bdi>{name(row.legalName, row.legalNameAr)}</bdi>,
    },
    {
      key: 'phone',
      header: t('field.phone'),
      share: 1.1,
      cell: (row) => row.phone && <Figure className="text-ink2">{row.phone}</Figure>,
    },
    bucket('notDue'),
    ...LATE.map((key) => bucket(key)),
    bucket('uninvoicedDeliveries'),
    bucket('unallocated'),
    bucket('totalDue', 1.3),
  ];
  return (
    <LedgerPage
      title={t('statements.title')}
      hint={t('statements.hint')}
      filters={
        <CheckField
          label={t('statements.onlyOverdue')}
          checked={onlyOverdue}
          onChange={setOnlyOverdue}
        />
      }
    >
      {totals && (
        <dl className="mb-4 grid grid-cols-3 border-y border-ink min-[900px]:grid-cols-8">
          {(['notDue', ...LATE, 'uninvoicedDeliveries', 'unallocated', 'totalDue'] as const).map(
            (key) => (
              <div
                key={key}
                className={cx(
                  'border-s border-rule px-4 py-2 first:border-s-0',
                  key === 'totalDue' && 'bg-ink text-sheet',
                )}
              >
                <dt className="text-[13px] font-medium">{t(`aging.short.${key}`)}</dt>
                <dd
                  className={cx(
                    'figure text-[20px] font-semibold rtl:text-right',
                    (key === 'd61to90' || key === 'over90') &&
                      isPositive(totals[key]) &&
                      'text-stamp',
                  )}
                >
                  {formatAmount(totals[key])}
                </dd>
              </div>
            ),
          )}
        </dl>
      )}
      <PagedTable
        pages={{ ...pages, items: pages.data?.pages.flatMap(({ items }) => items) }}
        minWidth={1140}
        label={t('statements.title')}
        columns={columns}
        rowKey={(row) => row.clientId}
        rowHref={(row) => `${STATEMENTS}/${row.clientId}`}
        empty={<EmptyState title={t('statements.none')}>{t('statements.noneHint')}</EmptyState>}
      />
    </LedgerPage>
  );
}

type Item = ResponseOf<typeof api.clients.statement>['lines'][number];
type OpenItem = ResponseOf<typeof api.clients.openItems>['items'][number];
type View = 'lines' | 'open';

function ClientStatement({ id }: { id: string }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const today = algiersDate(new Date());
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const [view, setView] = useState<View>('lines');
  const client = useApi(api.clients.get, { params: { id } }, { enabled: can(api.clients.get) });
  const ready = /^\d{4}-\d{2}-\d{2}$/;
  const ordered = from <= to;
  const statement = useApi(
    api.clients.statement,
    { params: { id }, query: { from, to } },
    { enabled: ready.test(from) && ready.test(to) && ordered, keepPrevious: true },
  );
  const open = useApi(api.clients.openItems, { params: { id } });
  const aging = useApi(api.clients.aging, { params: { id } });
  useShortcuts([
    ...(can(api.payments.receive)
      ? [
          {
            combo: 'F10',
            label: t('file.receive'),
            run: () => {
              navigate(`/treasury/payments/new?client=${id}`);
            },
          },
        ]
      : []),
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(STATEMENTS);
      },
    },
  ]);
  const reference = (row: Item | OpenItem) =>
    row.salesDocumentId ? (
      <GoLink
        href={hrefOf({
          id: row.salesDocumentId,
          type: row.kind === 'AVOIR' ? 'AVOIR' : 'FACTURE',
        })}
      >
        <Figure>{row.reference}</Figure>
      </GoLink>
    ) : (
      <Figure>{row.reference ?? '–'}</Figure>
    );
  const amount = (value: string, className?: string) =>
    isZero(value) ? null : <Amount value={value} {...(className ? { className } : {})} />;
  const lines: Column<Item>[] = [
    {
      key: 'date',
      header: t('line.date'),
      share: 1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'kind',
      header: t('line.kind'),
      share: 1.6,
      cell: (row) => row.label ?? t(`ledger.${row.kind}`),
    },
    { key: 'reference', header: t('line.reference'), share: 1.5, cell: reference },
    {
      key: 'debit',
      header: t('line.debit'),
      figure: true,
      share: 1.2,
      cell: (row) => amount(row.debit),
    },
    {
      key: 'credit',
      header: t('line.credit'),
      figure: true,
      share: 1.2,
      cell: (row) => amount(row.credit),
    },
    {
      key: 'balance',
      header: t('line.balance'),
      figure: true,
      share: 1.3,
      cell: (row) => <Amount value={row.balance} className="font-semibold" />,
    },
  ];
  const opens: Column<OpenItem>[] = [
    { key: 'reference', header: t('line.reference'), share: 1.6, cell: reference },
    {
      key: 'date',
      header: t('line.date'),
      share: 1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'due',
      header: t('line.due'),
      share: 1.8,
      cell: (row) => (
        <>
          <DateText value={row.dueDate} />{' '}
          {row.daysOverdue > 0 && (
            <span className="text-label font-semibold text-stamp">
              {t('line.late', { count: row.daysOverdue })}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'amount',
      header: t('line.amount'),
      figure: true,
      share: 1.2,
      cell: (row) => <Amount value={row.amount} />,
    },
    {
      key: 'settled',
      header: t('line.settled'),
      figure: true,
      share: 1.2,
      cell: (row) => amount(row.settled),
    },
    {
      key: 'remaining',
      header: t('line.remaining'),
      figure: true,
      share: 1.3,
      cell: (row) => <Amount value={row.remaining} className="font-semibold" />,
    },
  ];
  const error = client.error ?? statement.error ?? open.error;
  const { data } = statement;
  const buckets = aging.data?.buckets;
  return (
    <Workspace
      aside={
        <>
          {buckets && (
            <Box title={t('aging.title')}>
              {(['notDue', ...LATE, 'unallocated'] as const).map((key) => (
                <Line key={key} label={t(`aging.${key}`)}>
                  <Amount value={buckets[key]} />
                </Line>
              ))}
            </Box>
          )}
          {data && (
            <Box title={t('statement.period')}>
              <Line label={t('statement.opening')}>
                <Amount value={data.openingBalance} />
              </Line>
              <Line label={t('line.debit')}>
                <Amount value={data.totalDebit} />
              </Line>
              <Line label={t('line.credit')}>
                <Amount value={data.totalCredit} />
              </Line>
              {!isZero(data.uninvoicedDeliveries) && (
                <>
                  <Line label={t('statement.balance')}>
                    <Amount value={data.closingBalance} />
                  </Line>
                  <Line label={t('statement.uninvoiced')}>
                    <Amount value={data.uninvoicedDeliveries} />
                  </Line>
                </>
              )}
            </Box>
          )}
          {data && (
            <NetPanel
              label={t(isNegative(data.totalDue) ? 'statement.weOwe' : 'statement.closing')}
              below={t('dza')}
            >
              {formatAmount(data.totalDue.replace(/^-/, ''))}
            </NetPanel>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 pt-5 pb-4">
        <div className="min-w-0">
          <p className="text-ink2">{t('statement.title')}</p>
          <h1 className="text-title">
            {client.data && <bdi>{name(client.data.legalName, client.data.legalNameAr)}</bdi>}
          </h1>
          <p className="mt-1">
            <GoLink href={`${DIRECTORY}/${id}`}>{t('statement.openFile')}</GoLink>
          </p>
        </div>
        {view === 'lines' && (
          <div className="flex gap-3">
            <DateField
              className="w-[130px]"
              label={t('statement.from')}
              value={from}
              onChange={setFrom}
            />
            <DateField
              className="w-[130px]"
              label={t('statement.to')}
              value={to}
              error={ordered ? undefined : t('exemption.order')}
              onChange={setTo}
            />
          </div>
        )}
      </div>
      <Lanes<View>
        label={t('statement.view')}
        value={view}
        onChange={setView}
        lanes={[
          { key: 'lines', label: t('statement.lines'), count: data?.lines.length },
          { key: 'open', label: t('statement.open'), count: open.data?.items.length },
        ]}
      />
      <div className="px-6 pb-8">
        {error ? (
          <ErrorNotice className="mt-4" error={error} />
        ) : view === 'lines' ? (
          data ? (
            <DataTable
              label={t('statement.lines')}
              columns={lines}
              rows={data.lines}
              rowKey={(row) => row.id}
              loading={statement.isFetching}
              empty={
                <div className="pt-4">
                  <EmptyState title={t('statement.none')} />
                </div>
              }
            />
          ) : (
            <LoadingLine active />
          )
        ) : (
          <DataTable
            label={t('statement.open')}
            columns={opens}
            rows={open.data?.items}
            rowKey={(row) => row.entryId}
            loading={open.isFetching}
            empty={
              <div className="pt-4">
                <EmptyState title={t('statement.noneOpen')} />
              </div>
            }
          />
        )}
        {data && ordered && (
          <PrintAction
            endpoint={api.prints.clientStatement}
            id={id}
            papers={['A4']}
            period={{ from, to }}
          />
        )}
      </div>
    </Workspace>
  );
}
