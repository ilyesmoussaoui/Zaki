import { api } from '@zaki/contracts';
import { formatAmount, formatRate } from '@zaki/i18n';
import { Amount, Box, Count, ErrorNotice, GoLink, Line, Quantity, Workspace } from '@zaki/ui';
import { useApi } from '../api.js';
import {
  compare,
  isNegative,
  isPositive,
  isZero,
  multiply,
  quotient,
  round,
  share,
  subtract,
} from '../decimal.js';
import { Bars } from './bars.js';
import {
  Breakdown,
  firstBar,
  Headline,
  Moved,
  RangeText,
  ReportHead,
  useBars,
  useReportState,
  useRowName,
} from './desk.js';
import { change, keyOf, shorten, signedAmount } from './figures.js';
import { useT } from './messages.js';

type Report = api.SalesReport;
type Row = Report['rows'][number];

export function SalesReport() {
  const t = useT();
  const state = useReportState();
  const { period, by, setPeriod } = state;
  const query = useApi(api.reports.sales, { query: { period, by } }, { keepPrevious: true });
  const toBars = useBars();
  const data = query.data;
  const head = (
    <ReportHead
      title={t('title.sales')}
      state={state}
      months={
        new Map(
          data?.months
            .filter((month) => !isZero(month.turnover))
            .map((month) => [month.period, { text: shorten(month.turnover, t, 'inMonth') }]),
        )
      }
    />
  );
  if (query.error || !data) {
    return (
      <Workspace>
        {head}
        {query.error && (
          <div className="p-5">
            <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
          </div>
        )}
      </Workspace>
    );
  }
  const { now, previous } = data;
  const moved = change(now.turnover, previous.turnover);
  const bars = toBars(data.period, data.series, (point) => point.turnover);
  const whole = now.turnover;
  const partOf = (value: string) =>
    isPositive(whole) && isPositive(value)
      ? round(quotient(multiply(value, '100'), whole), 0)
      : null;
  return (
    <Workspace aside={<Aside report={data} by={by} />}>
      {head}
      <Headline
        label={t('sales.turnover')}
        figure={formatAmount(now.turnover)}
        bad={isNegative(now.turnover)}
        below={
          <Compared
            moved={moved}
            before={isZero(previous.turnover) ? null : formatAmount(previous.turnover)}
            range={data.previousRange}
          />
        }
        facts={[
          { label: t('sales.invoiced'), value: <Amount value={now.invoiced} /> },
          { label: t('sales.credited'), value: <Amount value={now.credited} /> },
          { label: t('sales.ttc'), value: <Amount value={now.turnoverTtc} /> },
          { label: t('sales.invoices'), value: <Count value={now.invoices} /> },
          { label: t('sales.clients'), value: <Count value={now.clients} /> },
        ]}
      >
        <Bars
          key={data.period}
          title={t(data.period.length === 4 ? 'sales.byMonth' : 'sales.byDay')}
          bars={bars}
          start={firstBar(data.period, data.series, (point) => point.turnover)}
          exact={(value) => <Amount value={value} unit />}
          short={(value) => shorten(value, t)}
          onOpen={data.period.length === 4 ? setPeriod : undefined}
        />
      </Headline>
      <Breakdown<Row>
        state={state}
        rows={data.rows}
        loading={query.isFetching}
        others={
          data.others && (
            <p className="mt-3 text-ink2">
              {t('others', {
                count: data.others.count,
                amount: formatAmount(data.others.turnover),
              })}
            </p>
          )
        }
        file={{
          name: t('file.sales'),
          head: [
            t('column.quantity'),
            t('column.invoices'),
            t('column.turnover'),
            t('column.before'),
          ],
          cells: (row) => [
            { figure: row.quantity },
            { figure: String(row.invoices) },
            { figure: row.turnover },
            { figure: row.previousTurnover },
          ],
        }}
        columns={[
          {
            key: 'part',
            header: t('column.part'),
            share: 1.6,
            cell: (row) => {
              const part = partOf(row.turnover);
              return (
                part && (
                  <span className="flex items-center gap-2.5">
                    <span className="h-2 flex-1 bg-rule2">
                      <span
                        className="block h-full bg-carbon/40"
                        style={{ inlineSize: `${share(row.turnover, whole)}%` }}
                      />
                    </span>
                    <span className="figure w-10 text-ink2">{formatRate(part)}</span>
                  </span>
                )
              );
            },
          },
          by === 'PRODUCT'
            ? {
                key: 'quantity',
                header: t('column.quantity'),
                figure: true,
                cell: (row: Row) => row.quantity && <Quantity value={row.quantity} />,
              }
            : {
                key: 'invoices',
                header: t('column.invoices'),
                figure: true,
                share: 0.8,
                cell: (row: Row) => <Count value={row.invoices} />,
              },
          {
            key: 'turnover',
            header: t('column.turnover'),
            figure: true,
            share: 1.5,
            cell: (row) => <Amount value={row.turnover} className="font-semibold" />,
          },
          {
            key: 'change',
            header: t('column.change'),
            figure: true,
            cell: (row) => {
              const move = change(row.turnover, row.previousTurnover);
              if (move) return <Moved {...move} />;
              const isNew = isZero(row.previousTurnover) && isPositive(row.turnover);
              return isNew ? <span className="text-ink2">{t('new')}</span> : '=';
            },
          },
        ]}
      />
    </Workspace>
  );
}

export function Compared({
  moved,
  before,
  range,
}: {
  moved: { text: string; up: boolean } | null;
  before: string | null;
  range: { from: string; to: string };
}) {
  const t = useT();
  if (before === null) {
    return (
      <>
        {t('compare.none')} <RangeText range={range} />
      </>
    );
  }
  return (
    <>
      {moved && <Moved {...moved} />} {t('compare.against')}{' '}
      <span className="figure font-medium text-ink">{before}</span> <RangeText range={range} />
    </>
  );
}

/** What the turnover does not say yet, and who moved it. */
function Aside({ report, by }: { report: Report; by: api.ReportDimension }) {
  const t = useT();
  const rowName = useRowName(by);
  const { uninvoiced } = report;
  const moves = report.rows
    .map((row) => ({ row, gap: subtract(row.turnover, row.previousTurnover) }))
    .sort((a, b) => compare(b.gap, a.gap));
  const up = moves.filter(({ gap }) => isPositive(gap)).slice(0, 4);
  const down = moves
    .filter(({ gap }) => isNegative(gap))
    .slice(-4)
    .reverse();
  const list = (title: string, items: typeof moves, isFirst: boolean) =>
    items.length > 0 && (
      <Box title={title}>
        {isFirst && (
          <p className="mb-1 text-label text-ink2">
            {t('compare.with')} <RangeText range={report.previousRange} />
          </p>
        )}
        {items.map(({ row, gap }) => (
          <Line key={keyOf(row)} label={rowName(row)}>
            <span className={isPositive(gap) ? 'text-ok' : 'text-stamp'}>{signedAmount(gap)}</span>
          </Line>
        ))}
      </Box>
    );
  return (
    <>
      {uninvoiced.deliveries > 0 && (
        <Box
          title={t('uninvoiced.title')}
          action={<GoLink href="/sales/deliveries">{t('uninvoiced.go')}</GoLink>}
        >
          <Line label={t('uninvoiced.count', { count: uninvoiced.deliveries })} strong>
            <Amount value={uninvoiced.amount} />
          </Line>
          <p className="mt-1 text-label text-ink2">{t('uninvoiced.hint')}</p>
        </Box>
      )}
      {list(t('moves.up'), up, true)}
      {list(t('moves.down'), down, up.length === 0)}
      <Box title={t('rules.title')}>
        <p className="text-ink2">{t('rules.sales')}</p>
      </Box>
    </>
  );
}
