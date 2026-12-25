import type { api } from '@zaki/contracts';
import { Prisma, type TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import type { Range } from './period.js';

/**
 * Read-only sums over validated sales. Everything stays in `numeric` inside PostgreSQL and
 * leaves as text, so no figure passes through a JavaScript number.
 */
type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;
const within = (column: Prisma.Sql, { from, to }: Range) =>
  Prisma.sql`${column} BETWEEN ${from}::date AND ${to}::date`;
const text = (sql: Prisma.Sql) => Prisma.sql`coalesce(${sql}, 0)::numeric(18,4)::text`;

/** An invoice bills and an avoir credits. Nothing else is turnover. */
const billed = (c: Company) => Prisma.sql`
  sales_documents d
 WHERE d.tenant_id = ${c.tenantId}::uuid AND d.dossier_id = ${c.dossierId}::uuid
   AND d.status = 'VALIDATED' AND d.type IN ('FACTURE', 'AVOIR')`;
const SIGN = Prisma.sql`CASE d.type WHEN 'AVOIR' THEN -1 ELSE 1 END`;
const ISSUED = Prisma.sql`d.issue_date`;

/** `margin_total` is empty until every item of the document has a cost. */
const COSTED = Prisma.sql`d.margin_total IS NOT NULL`;

export interface TotalsRow {
  readonly ttc: string;
  readonly invoiced: string;
  readonly credited: string;
  readonly invoices: number;
  readonly avoirs: number;
  readonly clients: number;
  readonly costed: string;
  readonly cost: string;
  readonly margin: string;
  readonly uncosted: number;
  readonly uncosted_ht: string;
}
export async function totals(tx: TenantTx, c: Company, range: Range): Promise<TotalsRow> {
  const [row] = await tx.$queryRaw<TotalsRow[]>`
    SELECT ${text(Prisma.sql`sum(${SIGN} * d.total_ttc)`)} AS ttc,
           ${text(Prisma.sql`sum(d.total_ht) FILTER (WHERE d.type = 'FACTURE')`)} AS invoiced,
           ${text(Prisma.sql`sum(d.total_ht) FILTER (WHERE d.type = 'AVOIR')`)} AS credited,
           (count(*) FILTER (WHERE d.type = 'FACTURE'))::int AS invoices,
           (count(*) FILTER (WHERE d.type = 'AVOIR'))::int AS avoirs,
           (count(DISTINCT d.partner_id) FILTER (WHERE d.type = 'FACTURE'))::int AS clients,
           ${text(Prisma.sql`sum(${SIGN} * d.total_ht) FILTER (WHERE ${COSTED})`)} AS costed,
           ${text(Prisma.sql`sum(${SIGN} * d.cost_total) FILTER (WHERE ${COSTED})`)} AS cost,
           ${text(Prisma.sql`sum(${SIGN} * d.margin_total)`)} AS margin,
           (count(*) FILTER (WHERE d.type = 'FACTURE' AND NOT (${COSTED})))::int AS uncosted,
           ${text(Prisma.sql`sum(${SIGN} * d.total_ht) FILTER (WHERE NOT (${COSTED}))`)} AS uncosted_ht
      FROM ${billed(c)} AND ${within(ISSUED, range)}`;
  if (!row) throw new Error('An aggregate always gives one row');
  return row;
}

export interface SeriesRow {
  readonly on: string;
  readonly turnover: string;
  readonly costed: string;
  readonly margin: string;
}
/** Only the days, or the months, on which something was billed. */
export const series = (
  tx: TenantTx,
  c: Company,
  range: Range,
  step: 'day' | 'month',
): Promise<SeriesRow[]> => tx.$queryRaw`
  SELECT to_char(d.issue_date, ${step === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM'}) AS "on",
         ${text(Prisma.sql`sum(${SIGN} * d.total_ht)`)} AS turnover,
         ${text(Prisma.sql`sum(${SIGN} * d.total_ht) FILTER (WHERE ${COSTED})`)} AS costed,
         ${text(Prisma.sql`sum(${SIGN} * d.margin_total)`)} AS margin
    FROM ${billed(c)} AND ${within(ISSUED, range)}
   GROUP BY 1 ORDER BY 1`;

/**
 * What a line cost. Office sales keep it on the line. The lines of a van sale are closed
 * before their cost is known, so theirs is read from the stock movements that carry it. An
 * avoir without a cost gives none back: the client kept the goods.
 */
const LINE_COST = Prisma.sql`round(coalesce(l.unit_cost * l.quantity, van.cost, 0), 4)`;
const VAN_COST = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT abs(sum(k.value)) AS cost
      FROM stock_movements m
      JOIN stock_movements k ON k.tenant_id = m.tenant_id AND k.dossier_id = m.dossier_id
       AND k.cost_of_id = m.id
     WHERE m.tenant_id = l.tenant_id AND m.dossier_id = l.dossier_id AND m.sales_line_id = l.id
  ) van ON l.unit_cost IS NULL AND d.channel = 'VAN'`;
/** Bonus goods weigh on the line that earned them, here as in the owner's alerts. */
const PAID_LINE = Prisma.sql`
  LEFT JOIN sales_document_lines e ON e.tenant_id = l.tenant_id AND e.dossier_id = l.dossier_id
   AND e.id = l.free_for_line_id`;
const EARNER = Prisma.sql`coalesce(e.product_id, l.product_id)`;

interface Dimension {
  readonly key: Prisma.Sql;
  readonly join: Prisma.Sql;
  readonly code: Prisma.Sql;
  readonly name: Prisma.Sql;
  readonly nameAr: Prisma.Sql;
}
const NONE = Prisma.sql`NULL::text`;
const PRODUCT = Prisma.sql`
  LEFT JOIN products p ON p.tenant_id = l.tenant_id AND p.id = ${EARNER}`;
const DIMENSIONS: Readonly<Record<api.ReportDimension, Dimension>> = {
  CLIENT: {
    key: Prisma.sql`d.partner_id`,
    join: Prisma.sql`LEFT JOIN partners n ON n.tenant_id = g.tenant_id AND n.id = g.id`,
    code: Prisma.sql`n.code`,
    name: Prisma.sql`n.legal_name`,
    nameAr: Prisma.sql`n.legal_name_ar`,
  },
  PRODUCT: {
    key: EARNER,
    join: Prisma.sql`LEFT JOIN products n ON n.tenant_id = g.tenant_id AND n.id = g.id`,
    code: Prisma.sql`n.sku`,
    name: Prisma.sql`n.name_fr`,
    nameAr: Prisma.sql`n.name_ar`,
  },
  FAMILY: {
    key: Prisma.sql`p.family_id`,
    join: Prisma.sql`LEFT JOIN product_families n ON n.tenant_id = g.tenant_id AND n.id = g.id`,
    code: Prisma.sql`n.code`,
    name: Prisma.sql`n.name_fr`,
    nameAr: Prisma.sql`n.name_ar`,
  },
  REP: {
    key: Prisma.sql`d.sales_rep_id`,
    join: Prisma.sql`LEFT JOIN sales_reps n ON n.tenant_id = g.tenant_id AND n.id = g.id`,
    code: Prisma.sql`n.code`,
    name: Prisma.sql`n.full_name`,
    nameAr: NONE,
  },
  WAREHOUSE: {
    key: Prisma.sql`coalesce(l.warehouse_id, d.warehouse_id)`,
    join: Prisma.sql`LEFT JOIN warehouses n ON n.tenant_id = g.tenant_id AND n.id = g.id`,
    code: Prisma.sql`n.code`,
    name: Prisma.sql`n.name`,
    nameAr: Prisma.sql`n.name_ar`,
  },
};

export interface GroupRow {
  readonly id: string | null;
  readonly code: string | null;
  readonly name: string | null;
  readonly name_ar: string | null;
  readonly quantity: string;
  readonly invoices: number;
  readonly turnover: string;
  readonly previous_turnover: string;
  readonly costed: string;
  readonly cost: string;
  readonly previous_costed: string;
  readonly previous_cost: string;
}
/** Both periods in one pass over the lines, one row for each client, product and so on. */
export function groups(
  tx: TenantTx,
  c: Company,
  range: Range,
  previous: Range,
  by: api.ReportDimension,
): Promise<GroupRow[]> {
  const { key, join, code, name, nameAr } = DIMENSIONS[by];
  return tx.$queryRaw`
    WITH sold AS (
      SELECT d.tenant_id, ${key} AS id, d.id AS document_id, d.type,
             ${within(ISSUED, range)} AS is_now, ${COSTED} AS is_costed,
             ${SIGN} * l.line_ht AS ht, ${SIGN} * ${LINE_COST} AS cost,
             -- Neither a bonus nor an avoir that only lowers a price is a quantity sold.
             CASE WHEN NOT l.is_free_goods AND (d.type = 'FACTURE' OR l.unit_cost IS NOT NULL)
                  THEN ${SIGN} * l.quantity ELSE 0 END AS quantity
        FROM sales_document_lines l
        JOIN sales_documents d ON d.tenant_id = l.tenant_id AND d.dossier_id = l.dossier_id
         AND d.id = l.document_id
        ${PAID_LINE}
        ${by === 'FAMILY' ? PRODUCT : Prisma.empty}
        ${VAN_COST}
       WHERE d.tenant_id = ${c.tenantId}::uuid AND d.dossier_id = ${c.dossierId}::uuid
         AND d.status = 'VALIDATED' AND d.type IN ('FACTURE', 'AVOIR')
         AND (${within(ISSUED, range)} OR ${within(ISSUED, previous)})
    ), g AS (
      SELECT tenant_id, id,
             sum(quantity) FILTER (WHERE is_now) AS quantity,
             (count(DISTINCT document_id) FILTER (WHERE is_now AND type = 'FACTURE'))::int AS invoices,
             sum(ht) FILTER (WHERE is_now) AS turnover,
             sum(ht) FILTER (WHERE NOT is_now) AS previous_turnover,
             sum(ht) FILTER (WHERE is_now AND is_costed) AS costed,
             sum(cost) FILTER (WHERE is_now AND is_costed) AS cost,
             sum(ht) FILTER (WHERE NOT is_now AND is_costed) AS previous_costed,
             sum(cost) FILTER (WHERE NOT is_now AND is_costed) AS previous_cost
        FROM sold GROUP BY tenant_id, id
    )
    SELECT g.id, ${code} AS code, ${name} AS name, ${nameAr} AS name_ar, g.invoices,
           ${text(Prisma.sql`g.quantity`)} AS quantity,
           ${text(Prisma.sql`g.turnover`)} AS turnover,
           ${text(Prisma.sql`g.previous_turnover`)} AS previous_turnover,
           ${text(Prisma.sql`g.costed`)} AS costed, ${text(Prisma.sql`g.cost`)} AS cost,
           ${text(Prisma.sql`g.previous_costed`)} AS previous_costed,
           ${text(Prisma.sql`g.previous_cost`)} AS previous_cost
      FROM g ${join}
     ORDER BY coalesce(g.turnover, 0) DESC, name NULLS LAST, g.id`;
}

/** A BL keeps the share of its amount that no invoice has taken. */
export async function uninvoiced(
  tx: TenantTx,
  c: Company,
  range: Range,
): Promise<{ deliveries: number; amount: string }> {
  const [row] = await tx.$queryRaw<{ deliveries: number; amount: string }[]>`
    SELECT count(DISTINCT d.id)::int AS deliveries,
           ${text(Prisma.sql`sum(l.line_ht * greatest(l.quantity - done.quantity, 0) / nullif(l.quantity, 0))`)} AS amount
      FROM sales_documents d
      JOIN sales_document_lines l ON l.tenant_id = d.tenant_id AND l.dossier_id = d.dossier_id
       AND l.document_id = d.id
     CROSS JOIN LATERAL (
       SELECT coalesce(sum(k.quantity), 0) AS quantity
         FROM sales_line_links k
         JOIN sales_document_lines t ON t.tenant_id = k.tenant_id AND t.id = k.target_line_id
         JOIN sales_documents i ON i.tenant_id = t.tenant_id AND i.id = t.document_id
        WHERE k.tenant_id = l.tenant_id AND k.source_line_id = l.id
          AND i.type = 'FACTURE' AND i.status = 'VALIDATED' AND i.cancellation_status <> 'CANCELLED'
     ) done
     WHERE d.tenant_id = ${c.tenantId}::uuid AND d.dossier_id = ${c.dossierId}::uuid
       AND d.type = 'BL' AND d.status = 'VALIDATED' AND d.cancellation_status <> 'CANCELLED'
       AND d.fulfilment_status IN ('OPEN', 'PARTIAL')
       AND ${within(ISSUED, range)}`;
  return row ?? { deliveries: 0, amount: '0.0000' };
}

export interface LossRow {
  readonly document_id: string;
  readonly number: string | null;
  readonly issue_date: string;
  readonly product: string;
  readonly product_ar: string | null;
  readonly client: string;
  readonly client_ar: string | null;
  readonly loss: string;
  readonly approved_by: string | null;
}
/**
 * Every invoiced line that earned less than it cost, its bonus goods included. Lines invoiced
 * from a delivery note are here too, while the alerts only tell of each loss once.
 */
export const belowCost = (
  tx: TenantTx,
  c: Company,
  range: Range,
  limit: number,
): Promise<LossRow[]> => tx.$queryRaw`
  WITH paid AS (
    SELECT coalesce(l.free_for_line_id, l.id) AS id, sum(${LINE_COST}) - sum(l.line_ht) AS loss
      FROM sales_documents d
      JOIN sales_document_lines l ON l.tenant_id = d.tenant_id AND l.dossier_id = d.dossier_id
       AND l.document_id = d.id
      ${VAN_COST}
     WHERE d.tenant_id = ${c.tenantId}::uuid AND d.dossier_id = ${c.dossierId}::uuid
       AND d.status = 'VALIDATED' AND d.type = 'FACTURE' AND ${COSTED}
       AND d.cancellation_status <> 'CANCELLED' AND l.product_id IS NOT NULL
       AND ${within(ISSUED, range)}
     GROUP BY 1 HAVING sum(${LINE_COST}) > sum(l.line_ht)
  )
  SELECT d.id AS document_id, d.number, to_char(d.issue_date, 'YYYY-MM-DD') AS issue_date,
         p.name_fr AS product, p.name_ar AS product_ar,
         n.legal_name AS client, n.legal_name_ar AS client_ar,
         ${text(Prisma.sql`paid.loss`)} AS loss, u.full_name AS approved_by
    FROM paid
    JOIN sales_document_lines l ON l.tenant_id = ${c.tenantId}::uuid AND l.id = paid.id
    JOIN sales_documents d ON d.tenant_id = l.tenant_id AND d.dossier_id = l.dossier_id
     AND d.id = l.document_id
    JOIN products p ON p.tenant_id = l.tenant_id AND p.id = l.product_id
    JOIN partners n ON n.tenant_id = d.tenant_id AND n.id = d.partner_id
    LEFT JOIN users u ON u.tenant_id = d.tenant_id AND u.id = d.below_margin_approved_by_id
   ORDER BY paid.loss DESC, d.issue_date DESC, l.id
   LIMIT ${limit}`;
