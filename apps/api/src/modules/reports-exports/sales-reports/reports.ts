import type { api } from '@zaki/contracts';
import { D, sum, toAmount, type Decimal } from '@zaki/fiscal-engine';
import type { Database } from '../../../platform/database/index.js';
import { inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { reportPeriodOf } from './period.js';
import {
  belowCost,
  groups,
  series,
  totals,
  uninvoiced,
  type GroupRow,
  type TotalsRow,
} from './queries.js';

type SalesReport = api.SalesReport;
type MarginReport = api.MarginReport;

export interface ReportDeps {
  readonly db: Database;
}
interface Query {
  readonly period: string;
  readonly by: api.ReportDimension;
}

/** Enough for any table a person reads. The rest is added up in one row. */
const MAX_ROWS = 300;
const MAX_LOSSES = 20;

const addUp = (values: readonly string[]): string => toAmount(sum(values.map((v) => D(v))));
/** In percent with two decimals, half up, as on the owner's dashboard. */
const rateOf = (margin: Decimal, turnover: Decimal): string | null =>
  turnover.gt(0) ? margin.times(100).div(turnover).toFixed(2) : null;
const figures = (turnover: string, cost: string) => {
  const margin = D(turnover).minus(cost);
  return { turnover, cost, margin: toAmount(margin), rate: rateOf(margin, D(turnover)) };
};
const salesFigures = (row: TotalsRow): SalesReport['now'] => ({
  turnover: toAmount(D(row.invoiced).minus(row.credited)),
  turnoverTtc: row.ttc,
  invoiced: row.invoiced,
  credited: row.credited,
  invoices: row.invoices,
  avoirs: row.avoirs,
  clients: row.clients,
});
const subject = ({ id, code, name, name_ar }: GroupRow) => ({ id, code, name, nameAr: name_ar });

const monthsOf = (year: string): string[] =>
  Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`);
const wholeYear = (year: string) => ({ from: `${year}-01-01`, to: `${year}-12-31` });

export function readSalesReport(
  { db }: ReportDeps,
  ctx: TenantContext,
  { period, by }: Query,
): Promise<SalesReport> {
  const company = inDossier(ctx);
  const { year, step, range, previous } = reportPeriodOf(period, ctx.fiscalDate);
  return db.withTenant(ctx, async (tx) => {
    const now = await totals(tx, company, range);
    const before = await totals(tx, company, previous);
    const months = new Map(
      (await series(tx, company, wholeYear(year), 'month')).map((row) => [row.on, row.turnover]),
    );
    const rows = await groups(tx, company, range, previous, by);
    const rest = rows.slice(MAX_ROWS);
    return {
      period,
      range,
      previousRange: previous,
      now: salesFigures(now),
      previous: salesFigures(before),
      series: (await series(tx, company, range, step)).map(({ on, turnover }) => ({
        on,
        turnover,
      })),
      months: monthsOf(year).map((month) => ({
        period: month,
        turnover: months.get(month) ?? '0.0000',
      })),
      rows: rows.slice(0, MAX_ROWS).map((row) => ({
        ...subject(row),
        quantity: by === 'PRODUCT' && row.id ? row.quantity : null,
        invoices: row.invoices,
        turnover: row.turnover,
        previousTurnover: row.previous_turnover,
      })),
      others:
        rest.length === 0
          ? null
          : { count: rest.length, turnover: addUp(rest.map((row) => row.turnover)) },
      uninvoiced: await uninvoiced(tx, company, range),
    };
  });
}

export function readMarginReport(
  { db }: ReportDeps,
  ctx: TenantContext,
  { period, by }: Query,
): Promise<MarginReport> {
  const company = inDossier(ctx);
  const { year, step, range, previous } = reportPeriodOf(period, ctx.fiscalDate);
  return db.withTenant(ctx, async (tx) => {
    const now = await totals(tx, company, range);
    const before = await totals(tx, company, previous);
    const months = new Map(
      (await series(tx, company, wholeYear(year), 'month')).map((row) => [row.on, row]),
    );
    const byMargin = (a: GroupRow, b: GroupRow) =>
      D(b.costed).minus(b.cost).cmp(D(a.costed).minus(a.cost));
    const rows = (await groups(tx, company, range, previous, by)).sort(byMargin);
    const rest = rows.slice(MAX_ROWS);
    return {
      period,
      range,
      previousRange: previous,
      now: figures(now.costed, now.cost),
      previous: figures(before.costed, before.cost),
      series: (await series(tx, company, range, step)).map((row) => ({
        on: row.on,
        margin: row.margin,
        rate: rateOf(D(row.margin), D(row.costed)),
      })),
      months: monthsOf(year).map((month) => {
        const row = months.get(month);
        return { period: month, rate: row ? rateOf(D(row.margin), D(row.costed)) : null };
      }),
      rows: rows.slice(0, MAX_ROWS).map((row) => ({
        ...subject(row),
        ...figures(row.costed, row.cost),
        previousRate: figures(row.previous_costed, row.previous_cost).rate,
      })),
      others:
        rest.length === 0
          ? null
          : {
              count: rest.length,
              ...figures(addUp(rest.map((r) => r.costed)), addUp(rest.map((r) => r.cost))),
            },
      uncosted: { documents: now.uncosted, turnover: now.uncosted_ht },
      belowCost: (await belowCost(tx, company, range, MAX_LOSSES)).map((row) => ({
        documentId: row.document_id,
        number: row.number,
        issueDate: row.issue_date,
        productName: row.product,
        productNameAr: row.product_ar,
        clientName: row.client,
        clientNameAr: row.client_ar,
        loss: row.loss,
        approvedBy: row.approved_by,
      })),
    };
  });
}
