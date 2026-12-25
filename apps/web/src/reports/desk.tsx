import type { api } from '@zaki/contracts';
import { formatDate } from '@zaki/i18n';
import {
  allows,
  Button,
  cx,
  DataTable,
  EmptyState,
  PageHead,
  Segmented,
  type Column,
  type SurfaceGate,
} from '@zaki/ui';
import { useState, type ReactNode } from 'react';
import { useSession } from '../session.js';
import { thisMonth, today, useCalendar, weekdayOf, yearOf } from '../shared/calendar.js';
import { compare } from '../decimal.js';
import { MonthStrip, YearStepper } from '../shared/months.js';
import { useNames } from '../shared/names.js';
import type { Bar } from './bars.js';
import { keyOf, saveFile, stepsOf, toCsv, type Cell } from './figures.js';
import { useT } from './messages.js';

/** The ways to cut a period. One depot, or no commissions, and that way is not offered. */
const WAYS: readonly (SurfaceGate & { by: api.ReportDimension })[] = [
  { by: 'CLIENT' },
  { by: 'PRODUCT' },
  { by: 'FAMILY' },
  { by: 'REP', module: 'sales_commissions' },
  { by: 'WAREHOUSE', module: 'multi_warehouse' },
];

export function useReportState() {
  const [period, setPeriod] = useState(thisMonth);
  const [by, setBy] = useState<api.ReportDimension>('CLIENT');
  return { period, setPeriod, by, setBy };
}
export type ReportState = ReturnType<typeof useReportState>;

/** The name of the report, its year, and the month looked at. */
export function ReportHead({
  title,
  state: { period, setPeriod },
  months,
}: {
  title: string;
  state: ReportState;
  /** What each month weighs, by `YYYY-MM`. */
  months: ReadonlyMap<string, { text: string; tone?: 'ok' | 'warn' | undefined }>;
}) {
  const t = useT();
  const year = yearOf(period);
  const wholeYear = period.length === 4;
  return (
    <>
      <div className="px-5 pt-4 pb-3">
        <PageHead
          title={title}
          action={
            <div className="flex flex-wrap items-center gap-4">
              <Segmented
                label={t('period.label')}
                value={wholeYear ? 'year' : 'month'}
                options={[
                  { value: 'month', label: t('view.month') },
                  { value: 'year', label: t('view.year') },
                ]}
                onChange={(view) => {
                  const now = thisMonth();
                  setPeriod(
                    view === 'year' ? String(year) : yearOf(now) === year ? now : `${year}-12`,
                  );
                }}
              />
              <YearStepper
                year={year}
                last={yearOf(thisMonth())}
                onChange={(next) => {
                  const moved = `${next}${period.slice(4)}`;
                  setPeriod(!wholeYear && moved > thisMonth() ? thisMonth() : moved);
                }}
              />
            </div>
          }
        />
      </div>
      {!wholeYear && (
        <MonthStrip
          year={year}
          current={period}
          onChoose={setPeriod}
          last={thisMonth()}
          stateOf={(month) => months.get(month) ?? { text: '\u2013' }}
        />
      )}
    </>
  );
}

/** The bars of a period, with the days on which nothing was sold. */
export function useBars() {
  const calendar = useCalendar();
  return <Point extends { on: string }>(
    period: string,
    series: readonly Point[],
    valueOf: (point: Point) => string,
    noteOf: (point: Point) => string | undefined = () => undefined,
  ): Bar[] => {
    const points = new Map(series.map((point) => [point.on, point]));
    return stepsOf(period).map((key) => {
      const point = points.get(key);
      const isDay = key.length === 10;
      return {
        key,
        tick: isDay ? String(Number(key.slice(8))) : calendar.shortMonth(key),
        title: isDay ? calendar.day(key) : calendar.month(key),
        value: point ? valueOf(point) : '0',
        note: point && noteOf(point),
        quiet: isDay ? weekdayOf(key) === 5 || key > today() : key > thisMonth(),
      };
    });
  };
}
/** The bar shown first: the last day of sales while the period runs, then the best one. */
export function firstBar<Point extends { on: string }>(
  period: string,
  series: readonly Point[],
  valueOf: (point: Point) => string,
): string | undefined {
  if (today().startsWith(period)) return series.at(-1)?.on;
  return series.reduce<Point | undefined>(
    (best, point) => (best && compare(valueOf(best), valueOf(point)) >= 0 ? best : point),
    undefined,
  )?.on;
}

/** The figure the page is about, what it is made of, and the chart. */
export function Headline({
  label,
  figure,
  bad = false,
  below,
  facts,
  children,
}: {
  label: ReactNode;
  figure: ReactNode;
  bad?: boolean;
  below: ReactNode;
  facts: readonly { label: ReactNode; value: ReactNode }[];
  children: ReactNode;
}) {
  return (
    <div className="grid gap-x-10 gap-y-6 px-5 pt-5 pb-6 lg:grid-cols-[minmax(250px,3fr)_7fr]">
      <div>
        <h2 className="text-[15px]">{label}</h2>
        <p
          aria-live="polite"
          className={cx(
            'figure text-net leading-[1.15] font-semibold whitespace-nowrap rtl:text-right',
            bad && 'text-stamp',
          )}
        >
          {figure}
        </p>
        <div className="min-h-10 text-ink2">{below}</div>
        <dl className="mt-3 border-t border-ink">
          {facts.map((fact, index) => (
            <div
              key={index}
              className="flex min-h-[37px] items-baseline justify-between gap-4 border-b border-rule2 py-2"
            >
              <dt>{fact.label}</dt>
              <dd className="text-[16px] font-semibold">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {children}
    </div>
  );
}

export function RangeText({ range }: { range: { from: string; to: string } }) {
  const t = useT();
  return <>{t('range', { from: formatDate(range.from), to: formatDate(range.to) })}</>;
}

/** Up or down against the period before, in words for those who cannot see the colour. */
export function Moved({ text, up }: { text: string; up: boolean }) {
  return <span className={cx('figure font-semibold', up ? 'text-ok' : 'text-stamp')}>{text}</span>;
}

type Subject = Pick<api.SalesReport['rows'][number], 'id' | 'code' | 'name' | 'nameAr'>;
/** What to call a row: a free line has no product, a sale may have no sales person. */
export function useRowName(by: api.ReportDimension) {
  const t = useT();
  const nameOf = useNames();
  return (row: Subject) => (row.name ? nameOf(row.name, row.nameAr) : t(`none.${by}`));
}

const FIRST_ROWS = 15;

/** The same period cut five ways, and the file for whoever wants to go on in Excel. */
export function Breakdown<Row extends Subject>({
  state: { period, by, setBy },
  rows,
  loading,
  columns,
  file,
  others,
  minWidth = 680,
}: {
  state: ReportState;
  rows: readonly Row[] | undefined;
  loading: boolean;
  /** Without the name, which every report shows the same way. */
  columns: readonly Column<Row>[];
  file: { name: string; head: readonly string[]; cells: (row: Row) => readonly Cell[] };
  others: ReactNode;
  minWidth?: number;
}) {
  const t = useT();
  const { access } = useSession();
  const rowName = useRowName(by);
  const [isOpen, setIsOpen] = useState(false);
  const shown = isOpen ? rows : rows?.slice(0, FIRST_ROWS);
  const hidden = (rows?.length ?? 0) - (shown?.length ?? 0);
  return (
    <div className="mx-5 border-t-2 border-ink pt-4 pb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label={t('by.label')}
          value={by}
          options={WAYS.filter((way) => allows(way, access)).map((way) => ({
            value: way.by,
            label: t(`by.${way.by}`),
          }))}
          onChange={(next) => {
            setBy(next);
            setIsOpen(false);
          }}
        />
        {rows && rows.length > 0 && (
          <Button
            onClick={() => {
              const head = [t(`by.${by}`), t('column.code'), ...file.head];
              saveFile(
                `${file.name}-${period}.csv`,
                toCsv([
                  head.map((text) => ({ text })),
                  ...rows.map((row) => [
                    { text: rowName(row) },
                    { text: row.code ?? '' },
                    ...file.cells(row),
                  ]),
                ]),
              );
            }}
          >
            {t('action.csv')}
          </Button>
        )}
      </div>
      <DataTable
        label={t(`by.${by}`)}
        rows={shown}
        rowKey={keyOf}
        loading={loading}
        minWidth={minWidth}
        empty={<EmptyState title={t('empty.title')}>{t('empty.text')}</EmptyState>}
        columns={[
          {
            key: 'name',
            header: t(`by.${by}`),
            share: 3,
            cell: (row) => (
              <span className={cx('font-medium', !row.name && 'text-ink2')} title={rowName(row)}>
                {rowName(row)}
              </span>
            ),
          },
          ...columns,
        ]}
      />
      {hidden > 0 ? (
        <Button
          className="mt-4"
          onClick={() => {
            setIsOpen(true);
          }}
        >
          {t('action.all', { count: rows?.length ?? 0 })}
        </Button>
      ) : (
        others
      )}
    </div>
  );
}
