import { api } from '@zaki/contracts';
import { formatAmount, formatRate } from '@zaki/i18n';
import { Amount, Box, cx, DateText, ErrorNotice, GoLink, Line, Rate, Workspace } from '@zaki/ui';
import { useApi } from '../api.js';
import { isNegative, isZero } from '../decimal.js';
import { useNames } from '../shared/names.js';
import { Bars } from './bars.js';
import {
  Breakdown,
  firstBar,
  Headline,
  RangeText,
  ReportHead,
  useBars,
  useReportState,
} from './desk.js';
import { change, points, shorten } from './figures.js';
import { useT } from './messages.js';
import { Compared } from './sales.js';

type Report = api.MarginReport;
type Row = Report['rows'][number];

export function MarginReport() {
  const t = useT();
  const state = useReportState();
  const { period, by, setPeriod } = state;
  const query = useApi(api.reports.margins, { query: { period, by } }, { keepPrevious: true });
  const toBars = useBars();
  const data = query.data;
  const head = (
    <ReportHead
      title={t('title.margins')}
      state={state}
      months={
        new Map(
          data?.months.flatMap((month) =>
            month.rate === null ? [] : [[month.period, { text: formatRate(month.rate) }]],
          ),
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
  const gained = points(now.rate, previous.rate);
  const bars = toBars(
    data.period,
    data.series,
    (point) => point.margin,
    (point) => (point.rate === null ? undefined : formatRate(point.rate)),
  );
  return (
    <Workspace aside={<Aside report={data} />}>
      {head}
      <Headline
        label={t('margins.margin')}
        figure={formatAmount(now.margin)}
        bad={isNegative(now.margin)}
        below={
          <Compared
            moved={change(now.margin, previous.margin)}
            before={isZero(previous.margin) ? null : formatAmount(previous.margin)}
            range={data.previousRange}
          />
        }
        facts={[
          {
            label: t('margins.rate'),
            value: now.rate === null ? '\u2013' : <Rate value={now.rate} />,
          },
          {
            label: t('margins.rateMoved'),
            value: gained === null ? '=' : <Points value={gained} />,
          },
          { label: t('margins.turnover'), value: <Amount value={now.turnover} /> },
          { label: t('margins.cost'), value: <Amount value={now.cost} /> },
        ]}
      >
        <Bars
          key={data.period}
          title={t(data.period.length === 4 ? 'margins.byMonth' : 'margins.byDay')}
          bars={bars}
          start={firstBar(data.period, data.series, (point) => point.margin)}
          exact={(value) => <Amount value={value} unit />}
          short={(value) => shorten(value, t)}
          onOpen={data.period.length === 4 ? setPeriod : undefined}
        />
      </Headline>
      <Breakdown<Row>
        state={state}
        rows={data.rows}
        minWidth={780}
        loading={query.isFetching}
        others={
          data.others && (
            <p className="mt-3 text-ink2">
              {t('others', { count: data.others.count, amount: formatAmount(data.others.margin) })}
            </p>
          )
        }
        file={{
          name: t('file.margins'),
          head: [
            t('column.turnover'),
            t('column.cost'),
            t('column.margin'),
            t('column.rate'),
            t('column.rateBefore'),
          ],
          cells: (row) => [
            { figure: row.turnover },
            { figure: row.cost },
            { figure: row.margin },
            { figure: row.rate },
            { figure: row.previousRate },
          ],
        }}
        columns={[
          {
            key: 'turnover',
            header: t('column.turnover'),
            figure: true,
            share: 1.4,
            cell: (row) => <Amount value={row.turnover} />,
          },
          {
            key: 'cost',
            header: t('column.cost'),
            figure: true,
            share: 1.4,
            cell: (row) => <Amount value={row.cost} className="text-ink2" />,
          },
          {
            key: 'margin',
            header: t('column.margin'),
            figure: true,
            share: 1.4,
            cell: (row) => (
              <Amount
                value={row.margin}
                className={cx('font-semibold', isNegative(row.margin) && 'text-stamp')}
              />
            ),
          },
          {
            key: 'rate',
            header: t('column.rate'),
            figure: true,
            cell: (row) =>
              row.rate !== null && (
                <Rate
                  value={row.rate}
                  className={cx('font-semibold', isNegative(row.rate) && 'text-stamp')}
                />
              ),
          },
          {
            key: 'points',
            header: t('column.points'),
            figure: true,
            cell: (row) => {
              const move = points(row.rate, row.previousRate);
              return move && <Points value={move} />;
            },
          },
        ]}
      />
    </Workspace>
  );
}

function Points({ value }: { value: string }) {
  const t = useT();
  return (
    <span className={cx('font-semibold', value.startsWith('-') ? 'text-stamp' : 'text-ok')}>
      <span className="figure">{value}</span> {t('points')}
    </span>
  );
}

/** Where the margin leaks, and what it does not count yet. */
function Aside({ report }: { report: Report }) {
  const t = useT();
  const nameOf = useNames();
  const { belowCost, uncosted } = report;
  return (
    <>
      <Box title={t('below.title')}>
        {belowCost.length === 0 ? (
          <p className="text-ink2">{t('below.none')}</p>
        ) : (
          <ul>
            {belowCost.slice(0, 6).map((line, index) => (
              <li key={index} className="border-b border-rule2 py-2 last:border-0 last:pb-0">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">
                    {nameOf(line.productName, line.productNameAr)}
                  </span>
                  <Amount
                    value={`-${line.loss}`}
                    className="shrink-0 text-[16px] font-semibold text-stamp"
                  />
                </span>
                <span className="block text-label text-ink2">
                  {nameOf(line.clientName, line.clientNameAr)}
                </span>
                <span className="flex flex-wrap items-baseline gap-x-2 text-label text-ink2">
                  <GoLink href={`/sales/invoices/${line.documentId}`}>
                    <span className="figure">{line.number}</span>
                  </GoLink>
                  <DateText value={line.issueDate} />
                  {line.approvedBy && <span>{t('below.by', { name: line.approvedBy })}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Box>
      {uncosted.documents > 0 && (
        <Box title={t('uncosted.title')}>
          <Line label={t('uncosted.count', { count: uncosted.documents })} strong>
            <Amount value={uncosted.turnover} />
          </Line>
          <p className="mt-1 text-label text-ink2">{t('uncosted.hint')}</p>
        </Box>
      )}
      <Box title={t('rules.title')}>
        <p className="text-ink2">{t('rules.margins')}</p>
        <p className="mt-1.5 text-label text-ink2">
          <RangeText range={report.range} />
        </p>
      </Box>
    </>
  );
}
