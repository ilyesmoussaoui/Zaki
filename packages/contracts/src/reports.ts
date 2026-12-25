import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { decimalString, fiscalDate, uuid } from './primitives.js';

/** A month (`2026-12`) or a whole year (`2026`), up to today when it is not over. */
export const reportPeriod = z.string().regex(/^20\d{2}(-(0[1-9]|1[0-2]))?$/, 'period');
export const reportDimension = z.enum(['CLIENT', 'PRODUCT', 'FAMILY', 'REP', 'WAREHOUSE']);
export type ReportDimension = z.infer<typeof reportDimension>;

const reportQuery = z.strictObject({
  period: reportPeriod,
  by: reportDimension.default('CLIENT'),
});
const range = z.object({ from: fiscalDate, to: fiscalDate });

/** Who or what a row is about. All null: a free line, a sale without a sales person. */
const subject = {
  id: uuid.nullable(),
  code: z.string().nullable(),
  name: z.string().nullable(),
  nameAr: z.string().nullable(),
};

/**
 * Turnover is what validated invoices bill less what validated avoirs credit, before tax and
 * after every discount, on the date of the document.
 */
const salesFigures = z.object({
  turnover: decimalString,
  /** Taxes included, before stamp duty: the figure of the owner's dashboard. */
  turnoverTtc: decimalString,
  invoiced: decimalString,
  credited: decimalString,
  invoices: z.int().nonnegative(),
  avoirs: z.int().nonnegative(),
  clients: z.int().nonnegative(),
});

/**
 * Cost and margin of documents whose goods all have a cost. The turnover here is theirs
 * only, so the rate is honest. `rate` is the margin in percent of that turnover.
 */
const marginFigures = z.object({
  turnover: decimalString,
  cost: decimalString,
  margin: decimalString,
  rate: decimalString.nullable(),
});

const around = {
  period: reportPeriod,
  range,
  /** The same days of the month before, or of the year before. */
  previousRange: range,
};

export const salesReport = z.object({
  ...around,
  now: salesFigures,
  previous: salesFigures,
  /** By day in a month, by month in a year. */
  series: z.array(z.object({ on: z.string(), turnover: decimalString })),
  /** The twelve months of the year. */
  months: z.array(z.object({ period: reportPeriod, turnover: decimalString })),
  rows: z.array(
    z.object({
      ...subject,
      /** In base units, for products only. */
      quantity: decimalString.nullable(),
      invoices: z.int().nonnegative(),
      turnover: decimalString,
      previousTurnover: decimalString,
    }),
  ),
  /** What the rows leave out when there are too many. */
  others: z.object({ count: z.int().positive(), turnover: decimalString }).nullable(),
  /** Delivered in the period and not invoiced yet. It is not turnover. */
  uninvoiced: z.object({ deliveries: z.int().nonnegative(), amount: decimalString }),
});

export const marginReport = z.object({
  ...around,
  now: marginFigures,
  previous: marginFigures,
  series: z.array(
    z.object({ on: z.string(), margin: decimalString, rate: decimalString.nullable() }),
  ),
  months: z.array(z.object({ period: reportPeriod, rate: decimalString.nullable() })),
  rows: z.array(
    z.object({ ...subject, ...marginFigures.shape, previousRate: decimalString.nullable() }),
  ),
  others: z.object({ count: z.int().positive(), ...marginFigures.shape }).nullable(),
  /** Van sales wait for their cost until the office has received them. */
  uncosted: z.object({ documents: z.int().nonnegative(), turnover: decimalString }),
  /** Lines sold for less than they cost, the worst first. */
  belowCost: z.array(
    z.object({
      documentId: uuid,
      number: z.string().nullable(),
      issueDate: fiscalDate,
      productName: z.string(),
      productNameAr: z.string().nullable(),
      clientName: z.string(),
      clientNameAr: z.string().nullable(),
      /** What was lost on the line, as a positive amount. */
      loss: decimalString,
      approvedBy: z.string().nullable(),
    }),
  ),
});
export type SalesReport = z.infer<typeof salesReport>;
export type MarginReport = z.infer<typeof marginReport>;

const gate = { module: 'wholesale_core' } as const;
export const reports = {
  sales: endpoint({
    id: 'reports.sales',
    method: 'GET',
    path: '/api/v1/reports/sales',
    access: {
      audience: 'tenant',
      permission: 'reports.sales.read',
      gate,
      allowedUntil: 'READ_ONLY',
    },
    query: reportQuery,
    response: salesReport,
  }),
  margins: endpoint({
    id: 'reports.margins',
    method: 'GET',
    path: '/api/v1/reports/margins',
    access: {
      audience: 'tenant',
      permission: 'inventory.cost.read',
      gate,
      allowedUntil: 'READ_ONLY',
    },
    query: reportQuery,
    response: marginReport,
  }),
};
