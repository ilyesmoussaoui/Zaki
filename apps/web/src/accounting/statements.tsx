import { CheckField, cx, ErrorNotice, Figure, GoLink, Lanes, LoadingLine, Notice } from '@zaki/ui';
import { api, type api as Api, type ResponseOf } from '@zaki/contracts';
import { formatAmount, formatDate } from '@zaki/i18n';
import { Fragment, useState } from 'react';
import { useApi } from '../api.js';
import { isZero } from '../decimal.js';
import { FilterSelect, LedgerPage } from '../shared/ledger.js';
import { useT, type T } from './messages.js';
import { Paper, PaperPage } from './paper.js';
import { ProvisionalChip } from './parts.js';
import { ledgerHref, PERIODS } from './paths.js';
import {
  currentYear,
  PrintButton,
  useMonthNames,
  WithBooks,
  YearSelect,
  type Books,
} from './range.js';

export function Statements() {
  return <WithBooks>{(books) => <StatementsPage books={books} />}</WithBooks>;
}

type Data = ResponseOf<typeof api.financialStatements.get>;
type View = 'assets' | 'liabilities' | 'income';
const VIEWS = ['assets', 'liabilities', 'income'] as const;

function StatementsPage({ books }: { books: Books }) {
  const t = useT();
  const month = useMonthNames();
  const [view, setView] = useState<View>('assets');
  const [year, setYear] = useState(() => currentYear(books.years));
  const [asOf, setAsOf] = useState<string | null>(null);
  const [short, setShort] = useState(true);
  const until = asOf ?? year?.endsOn ?? '';
  const query = useApi(
    api.financialStatements.get,
    { query: { yearId: year?.id ?? '', asOf: until } },
    { enabled: year !== undefined, keepPrevious: true },
  );
  const { data } = query;
  const totalOf = (lines: readonly Api.FinancialLine[] | undefined) =>
    formatAmount(lines?.at(-1)?.amount ?? '0');
  if (!year) return null;
  return (
    <LedgerPage
      title={
        <span className="flex flex-wrap items-center gap-3">
          {t('statements.title')}
          {data && (
            <span className="text-body font-normal">
              <ProvisionalChip provisional={data.provisional} />
            </span>
          )}
        </span>
      }
      action={
        <div className="flex flex-wrap items-center gap-3">
          <YearSelect
            years={books.years}
            value={year}
            onChange={(next) => {
              setYear(next);
              setAsOf(null);
            }}
          />
          <span className="text-ink2">{t('statements.asOf')}</span>
          <FilterSelect
            label={t('statements.asOf')}
            value={until}
            options={year.periods.map(({ endsOn }) => ({ value: endsOn, label: month(endsOn) }))}
            onChange={setAsOf}
          />
          <PrintButton />
        </div>
      }
    >
      {query.error ? (
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          <LoadingLine active={query.isFetching} />
          <Lanes<View>
            label={t('statements.view')}
            value={view}
            onChange={setView}
            lanes={VIEWS.map((key) => ({
              key,
              label: t(`statements.${key}`),
              amount: totalOf(data?.[key]),
            }))}
          />
          {data && !isZero(data.difference) && (
            <Notice
              tone="bad"
              className="mt-4"
              title={t('statements.unbalanced')}
              action={<GoLink href={PERIODS}>{t('control.open')}</GoLink>}
            >
              {formatAmount(data.difference)} {t('dza')}. {t('statements.unbalancedHint')}
            </Notice>
          )}
          <div className="mt-3 mb-1 flex flex-wrap items-center justify-between gap-x-6">
            <h2 className="text-name">{t(`statements.${view}Title`)}</h2>
            <CheckField label={t('statements.empty')} checked={short} onChange={setShort} />
          </div>
          {data && <StatementTable data={data} view={view} short={short} />}
          {data?.provisional && <p className="mt-4 text-ink2">{t('statements.provisionalHint')}</p>}
        </>
      )}
      {data && (
        <Paper>
          {VIEWS.map((key) => (
            <PaperPage
              key={key}
              title={t(`statements.${key}Title`)}
              dates={datesOf(t, data, key)}
              company={data.company}
              provisional={data.provisional}
            >
              <StatementTable data={data} view={key} short={false} paper />
            </PaperPage>
          ))}
        </Paper>
      )}
    </LedgerPage>
  );
}

const datesOf = (t: T, data: Data, view: View) =>
  view === 'income'
    ? t('statements.fromTo', { from: formatDate(data.startsOn), to: formatDate(data.asOf) })
    : t('statements.at', { date: formatDate(data.asOf) });

const isEmpty = (line: Api.FinancialLine) =>
  line.level === 'LINE' &&
  [line.amount, line.previous, line.gross, line.depreciation].every(
    (value) => value === null || isZero(value),
  );

/** The layout of the order of 26 July 2008. A line opens on the accounts it adds up. */
function StatementTable({
  data,
  view,
  short,
  paper = false,
}: {
  data: Data;
  view: View;
  short: boolean;
  paper?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const lines = data[view].filter((line) => !short || !isEmpty(line));
  const split = view === 'assets';
  const figures = [
    ...(split
      ? [
          { key: 'gross' as const, label: t('statements.gross') },
          { key: 'depreciation' as const, label: t('statements.depreciation') },
        ]
      : []),
    { key: 'amount' as const, label: t(split ? 'statements.net' : 'statements.current') },
    { key: 'previous' as const, label: t('statements.previous') },
  ];
  const labelOf = (key: string) => (t.has(key) ? t(key) : key);
  return (
    <div className={cx(!paper && 'relative overflow-x-auto')}>
      <table
        aria-label={t(`statements.${view}Title`)}
        className={cx(
          'w-full table-fixed border-separate border-spacing-0',
          !paper && (split ? 'min-w-[820px]' : 'min-w-[620px]'),
        )}
      >
        <colgroup>
          <col />
          {figures.map(({ key }) => (
            <col key={key} style={{ width: split ? '15.5%' : '18%' }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th
              scope="col"
              className="h-[30px] border-y border-ink px-2 text-start text-label font-medium text-ink2"
            >
              {datesOf(t, data, view)}
            </th>
            {figures.map(({ key, label }) => (
              <th
                key={key}
                scope="col"
                className="figure-cell h-[30px] border-y border-s border-y-ink border-s-rule px-2 text-label leading-tight font-medium text-ink2"
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const heading = line.level === 'HEADING';
            const total = line.level === 'TOTAL';
            const strong = heading || total || line.level === 'SUBTOTAL';
            const opens = !paper && line.accounts.length > 0;
            const cell = cx(
              paper ? 'h-[23px]' : 'h-[34px]',
              total
                ? 'border-y-2 border-ink'
                : line.level === 'SUBTOTAL'
                  ? 'border-b border-b-ink3 bg-well'
                  : heading
                    ? 'border-b border-rule2 pt-2.5'
                    : 'border-b border-rule2',
            );
            return (
              <Fragment key={line.key}>
                <tr
                  className={cx(
                    'break-inside-avoid',
                    strong && 'font-semibold',
                    opens && 'hover:bg-well',
                  )}
                >
                  <th
                    scope="row"
                    className={cx(
                      cell,
                      'px-2 text-start',
                      strong ? 'font-semibold' : 'font-normal',
                    )}
                  >
                    {opens ? (
                      <button
                        type="button"
                        aria-expanded={open === line.key}
                        className="flex w-full items-center gap-2 text-start"
                        onClick={() => {
                          setOpen(open === line.key ? null : line.key);
                        }}
                      >
                        <span
                          aria-hidden
                          className={cx(
                            'grid size-4 shrink-0 place-items-center border border-ink3 text-[12px] leading-none',
                            open === line.key && 'bg-ink text-sheet',
                          )}
                        >
                          {open === line.key ? '−' : '+'}
                        </span>
                        {labelOf(line.key)}
                      </button>
                    ) : (
                      <span className={cx(!strong && !paper && 'ps-6')}>{labelOf(line.key)}</span>
                    )}
                  </th>
                  {figures.map(({ key }) => (
                    <td
                      key={key}
                      className={cx(
                        cell,
                        'figure-cell border-s border-s-rule px-2',
                        !paper && 'text-figure',
                        key === 'previous' && 'text-ink2',
                      )}
                    >
                      {line[key] !== null && !(isZero(line[key]) && line.level === 'LINE') && (
                        <Figure>{formatAmount(line[key])}</Figure>
                      )}
                    </td>
                  ))}
                </tr>
                {open === line.key &&
                  opens &&
                  line.accounts.map((account) => (
                    <tr key={account.code} className="bg-carbon-wash">
                      <td className="h-8 ps-9 pe-2">
                        <GoLink href={ledgerHref(account.code)}>
                          <Figure>{account.code}</Figure>
                        </GoLink>
                      </td>
                      {figures.map(({ key }) => (
                        <td key={key} className="figure-cell border-s border-s-rule px-2">
                          {key === 'amount' && <Figure>{formatAmount(account.amount)}</Figure>}
                        </td>
                      ))}
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
