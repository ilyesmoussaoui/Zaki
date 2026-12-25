import { cx, EmptyState, ErrorNotice, Figure, Segmented } from '@zaki/ui';
import { api, type ResponseOf } from '@zaki/contracts';
import { formatAmount, formatDate } from '@zaki/i18n';
import { useState } from 'react';
import { useApi } from '../api.js';
import { LedgerPage } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { BookTable, type BookColumn } from './book-table.js';
import { useT } from './messages.js';
import { Paper, PaperPage } from './paper.js';
import { ExportButton, Money, ProvisionalChip } from './parts.js';
import { ledgerHref } from './paths.js';
import { currentYear, PrintButton, RangePicker, useRange, WithBooks, type Books } from './range.js';

export function TrialBalance() {
  return <WithBooks>{(books) => <BalancePage books={books} />}</WithBooks>;
}

type Balance = ResponseOf<typeof api.trialBalance.get>;
type Row = Balance['rows'][number];
type Level = '2' | '3' | 'all';

function BalancePage({ books }: { books: Books }) {
  const t = useT();
  const [range, setRange] = useRange(books);
  const [level, setLevel] = useState<Level>('all');
  const balance = useApi(
    api.trialBalance.get,
    { query: { ...range, level } },
    { keepPrevious: true },
  );
  const { data } = balance;
  // Only for the head of the printed page.
  const year = currentYear(books.years);
  const statements = useApi(
    api.financialStatements.get,
    { query: { yearId: year?.id ?? '' } },
    { enabled: year !== undefined },
  );
  const dates = t('statements.fromTo', {
    from: formatDate(range.from),
    to: formatDate(range.to),
  });
  return (
    <LedgerPage
      title={
        <span className="flex flex-wrap items-center gap-3">
          {t('balance.title')}
          {data && (
            <span className="text-body font-normal">
              <ProvisionalChip provisional={data.provisional} />
            </span>
          )}
        </span>
      }
      action={
        <div className="flex flex-wrap items-center gap-3">
          <RangePicker books={books} range={range} onChange={setRange} />
          <ExportButton kind="trial-balance" range={range} />
          <PrintButton />
        </div>
      }
      filters={
        <Segmented<Level>
          label={t('balance.level')}
          value={level}
          options={(['2', '3', 'all'] as const).map((value) => ({
            value,
            label: t(`balance.level.${value}`),
          }))}
          onChange={setLevel}
        />
      }
    >
      {balance.error ? (
        <ErrorNotice error={balance.error} onRetry={() => void balance.refetch()} />
      ) : data?.rows.length === 0 ? (
        <EmptyState title={t('balance.none')}>{t('balance.noneHint')}</EmptyState>
      ) : (
        <>
          {data && <Proof balance={data} />}
          <SixColumns balance={data} loading={balance.isFetching} />
        </>
      )}
      {data && data.rows.length > 0 && (
        <Paper wide>
          <PaperPage
            title={t('balance.title')}
            dates={dates}
            company={statements.data?.company}
            provisional={data.provisional}
          >
            <SixColumns balance={data} whole />
          </PaperPage>
        </Paper>
      )}
    </LedgerPage>
  );
}

/** Decree 09-110, article 12: the balance agrees with itself and with the journals. */
function Proof({ balance }: { balance: Balance }) {
  const t = useT();
  const cells = [
    { label: t('balance.debits'), value: balance.totals.debit },
    { label: t('balance.credits'), value: balance.totals.credit },
    { label: t('balance.journals'), value: balance.journals.debit },
  ];
  return (
    <dl
      aria-label={t('balance.proof')}
      className="mb-4 flex flex-wrap items-stretch border-y border-ink"
    >
      {cells.map((cell, index) => (
        <div
          key={cell.label}
          className="flex items-center border-s border-rule py-2 pe-5 first:border-s-0"
        >
          {index > 0 && (
            <span
              aria-hidden
              className={cx(
                '-ms-[11px] me-3 grid size-[21px] place-items-center bg-sheet text-[17px] leading-none font-semibold',
                balance.balanced ? 'text-ok' : 'text-stamp',
              )}
            >
              {balance.balanced ? '=' : '≠'}
            </span>
          )}
          <div>
            <dt className="text-[13px] font-medium">{cell.label}</dt>
            <dd className="figure text-[21px] leading-tight font-semibold rtl:text-right">
              {formatAmount(cell.value)}
            </dd>
          </div>
        </div>
      ))}
      <div
        role="status"
        className={cx(
          'ms-auto flex items-center self-center font-semibold',
          balance.balanced ? 'text-ok' : 'text-stamp',
        )}
      >
        {t(balance.balanced ? 'balance.equal' : 'balance.unequal')}
      </div>
    </dl>
  );
}

const SIDES = [
  ['openingDebit', 'openingCredit'],
  ['debit', 'credit'],
  ['closingDebit', 'closingCredit'],
] as const;

function SixColumns({
  balance,
  loading = false,
  whole = false,
}: {
  balance: Balance | undefined;
  loading?: boolean;
  whole?: boolean;
}) {
  const t = useT();
  const name = useNames();
  const columns: BookColumn<Row>[] = [
    {
      key: 'account',
      header: t('col.account'),
      share: whole ? 3.2 : 4,
      cell: (row) => (
        <span style={{ paddingInlineStart: row.isTotal ? 0 : 14 }}>
          <Figure className={cx('inline-block', row.isTotal ? 'min-w-[38px]' : 'min-w-[58px]')}>
            {row.code}
          </Figure>{' '}
          <bdi>{name(row.nameFr, row.nameAr)}</bdi>
        </span>
      ),
      foot: t('col.total'),
    },
    ...SIDES.flatMap((pair) =>
      pair.map((key, index): BookColumn<Row> => ({
        key,
        header: t(index === 0 ? 'side.debit' : 'side.credit'),
        figure: true,
        opens: index === 0,
        share: 1.45,
        cell: (row) => <Money value={row[key]} />,
        foot: balance && <Money value={balance.totals[key]} />,
      })),
    ),
  ];
  return (
    <BookTable
      label={t('balance.title')}
      columns={columns}
      groups={[
        { key: 'account', span: 1 },
        { key: 'opening', label: t('balance.opening'), span: 2 },
        { key: 'movement', label: t('balance.movement'), span: 2 },
        { key: 'closing', label: t('balance.closing'), span: 2 },
      ]}
      rows={balance?.rows ?? []}
      rowKey={(row) => `${row.isTotal ? 'T' : ''}${row.code}`}
      rowHref={(row) => ledgerHref(row.code)}
      rowLevel={(row) => (row.isTotal ? 'total' : 'line')}
      loading={loading}
      minWidth={1080}
      whole={whole}
    />
  );
}
