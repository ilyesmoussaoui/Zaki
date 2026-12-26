import type { AlertFacts } from '@zaki/contracts';
import { Prisma, type TenantTx } from '../../../../platform/database/index.js';
import { D, text4, ZERO, type Decimal } from '../domain/amounts.js';
import { addDays, type IsoDate } from '../domain/calendar.js';

/**
 * The owner's figures, read straight from the tables of the other modules. This folder is the
 * one exception to "each module reads its own tables": it only reads, in one snapshot of the
 * database, and a sum over a day has no better home. No statement here writes.
 */
export interface Company {
  readonly tenantId: string;
  readonly dossierId: string;
}
const own = (c: Company, alias: string) => {
  const t = Prisma.raw(alias);
  return Prisma.sql`${t}.tenant_id = ${c.tenantId}::uuid AND ${t}.dossier_id = ${c.dossierId}::uuid`;
};

export interface DaySales {
  readonly ttc: Decimal;
  readonly ht: Decimal;
  readonly invoices: number;
  readonly avoirs: number;
  readonly avoirsTtc: Decimal;
  readonly margin: Decimal;
  /** The turnover the margin covers. */
  readonly marginHt: Decimal;
  readonly waiting: number;
}
export async function salesOf(tx: TenantTx, c: Company, date: IsoDate): Promise<DaySales> {
  type Row = Record<'ttc' | 'ht' | 'avoirs_ttc' | 'margin' | 'margin_ht', string> &
    Record<'invoices' | 'avoirs' | 'waiting', number>;
  const [row] = await tx.$queryRaw<Row[]>`
    SELECT coalesce(sum(s.sign * d.total_ttc), 0)::text AS ttc,
           coalesce(sum(s.sign * d.total_ht), 0)::text AS ht,
           count(*) FILTER (WHERE d.type = 'FACTURE')::int AS invoices,
           count(*) FILTER (WHERE d.type = 'AVOIR')::int AS avoirs,
           coalesce(sum(d.total_ttc) FILTER (WHERE d.type = 'AVOIR'), 0)::text AS avoirs_ttc,
           coalesce(sum(s.sign * d.margin_total), 0)::text AS margin,
           coalesce(sum(s.sign * d.total_ht) FILTER (WHERE d.margin_total IS NOT NULL), 0)::text AS margin_ht,
           count(*) FILTER (WHERE d.type = 'FACTURE' AND d.margin_total IS NULL)::int AS waiting
      FROM sales_documents d
     CROSS JOIN LATERAL (SELECT CASE d.type WHEN 'AVOIR' THEN -1 ELSE 1 END AS sign) s
     WHERE ${own(c, 'd')} AND d.type IN ('FACTURE', 'AVOIR') AND d.status = 'VALIDATED'
       AND d.issue_date = ${date}::date`;
  if (!row) throw new Error('A sum always has one row');
  return {
    ttc: D(row.ttc),
    ht: D(row.ht),
    invoices: row.invoices,
    avoirs: row.avoirs,
    avoirsTtc: D(row.avoirs_ttc),
    margin: D(row.margin),
    marginHt: D(row.margin_ht),
    waiting: row.waiting,
  };
}

/** Goods delivered that day whose invoice is still to be made, taxes included. */
export async function deliveredNotInvoiced(
  tx: TenantTx,
  c: Company,
  date: IsoDate,
): Promise<string> {
  const [row] = await tx.$queryRaw<{ ttc: string }[]>`
    SELECT coalesce(sum(round(l.line_ht * (1 + l.tva_rate / 100)
             * greatest(l.quantity - coalesce(i.quantity, 0), 0) / l.quantity, 2)), 0)::text AS ttc
      FROM sales_documents d
      JOIN sales_document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
      LEFT JOIN LATERAL (
        SELECT sum(k.quantity) AS quantity
          FROM sales_line_links k
          JOIN sales_document_lines t ON t.tenant_id = k.tenant_id AND t.id = k.target_line_id
          JOIN sales_documents f ON f.tenant_id = t.tenant_id AND f.id = t.document_id
         WHERE k.tenant_id = l.tenant_id AND k.source_line_id = l.id AND f.type = 'FACTURE'
           AND f.status = 'VALIDATED' AND f.cancellation_status <> 'CANCELLED') i ON true
     WHERE ${own(c, 'd')} AND d.type = 'BL' AND d.status = 'VALIDATED'
       AND d.fulfilment_status IN ('OPEN', 'PARTIAL') AND d.issue_date = ${date}::date
       AND l.quantity > 0`;
  return text4(row?.ttc ?? '0');
}

export async function lastDays(
  tx: TenantTx,
  c: Company,
  today: IsoDate,
  days: number,
): Promise<{ date: IsoDate; ttc: string }[]> {
  const rows = await tx.$queryRaw<{ date: IsoDate; ttc: string }[]>`
    SELECT to_char(day, 'YYYY-MM-DD') AS date,
           coalesce(sum(CASE d.type WHEN 'AVOIR' THEN -d.total_ttc ELSE d.total_ttc END), 0)::text AS ttc
      FROM generate_series(${addDays(today, 1 - days)}::date, ${today}::date, interval '1 day') day
      LEFT JOIN sales_documents d ON ${own(c, 'd')} AND d.type IN ('FACTURE', 'AVOIR')
           AND d.status = 'VALIDATED' AND d.issue_date = day::date
     GROUP BY day ORDER BY day`;
  return rows.map(({ date, ttc }) => ({ date, ttc: text4(ttc) }));
}

export interface ByPlace {
  readonly cash: Decimal;
  readonly bank: Decimal;
  readonly checks: Decimal;
}
const byPlace = (rows: readonly { kind: string; total: string }[]): ByPlace => {
  const of = (...kinds: string[]) =>
    rows
      .filter((row) => kinds.includes(row.kind))
      .reduce((total, row) => total.plus(D(row.total)), ZERO);
  return {
    cash: of('CASHBOX', 'VAN_CASHBOX'),
    bank: of('BANK', 'CCP'),
    checks: of('CHECK_PORTFOLIO'),
  };
};

/** Received from clients less what was given back or undone, by where the money went. */
export async function collectedOn(tx: TenantTx, c: Company, date: IsoDate): Promise<ByPlace> {
  return byPlace(
    await tx.$queryRaw<{ kind: string; total: string }[]>`
      SELECT a.kind::text AS kind,
             sum(CASE t.direction WHEN 'IN' THEN t.amount ELSE -t.amount END)::text AS total
        FROM treasury_transactions t
        JOIN treasury_accounts a ON a.tenant_id = t.tenant_id AND a.id = t.account_id
        LEFT JOIN treasury_transactions r ON r.tenant_id = t.tenant_id AND r.id = t.reverses_id
       WHERE ${own(c, 't')} AND t.transaction_date = ${date}::date
         AND coalesce(r.kind, t.kind) IN ('CUSTOMER_RECEIPT', 'CUSTOMER_REFUND')
       GROUP BY a.kind`,
  );
}

/**
 * What the company holds. Vans and checks are written from several chains, so their balance is
 * a sum. The others have one chain, where the last row carries the balance.
 */
export async function holdings(tx: TenantTx, c: Company): Promise<ByPlace> {
  return byPlace(
    await tx.$queryRaw<{ kind: string; total: string }[]>`
      SELECT a.kind::text AS kind, sum(CASE
               WHEN a.kind IN ('VAN_CASHBOX', 'CHECK_PORTFOLIO') THEN coalesce((
                 SELECT sum(CASE t.direction WHEN 'IN' THEN t.amount ELSE -t.amount END)
                   FROM treasury_transactions t WHERE ${own(c, 't')} AND t.account_id = a.id), 0)
               ELSE coalesce((
                 SELECT t.balance_after FROM treasury_transactions t
                  WHERE ${own(c, 't')} AND t.account_id = a.id
                  ORDER BY t.sequence_no DESC LIMIT 1), 0)
             END)::text AS total
        FROM treasury_accounts a WHERE ${own(c, 'a')} GROUP BY a.kind`,
  );
}

export interface CashboxDay {
  readonly accountId: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly isVan: boolean;
  readonly closed: boolean;
  readonly difference: string | null;
  readonly openSince: IsoDate | null;
}
/**
 * Cashboxes that moved or were closed that day, or that still hold an older day open. A van can
 * close several times a day: its differences are added up. Once the office has emptied it, it
 * holds nothing open, although that last movement waits for the next closing.
 */
export async function cashboxes(tx: TenantTx, c: Company, date: IsoDate): Promise<CashboxDay[]> {
  return tx.$queryRaw<CashboxDay[]>`
    SELECT a.id AS "accountId", a.name, a.name_ar AS "nameAr", a.kind = 'VAN_CASHBOX' AS "isVan",
           z.count > 0 AS closed, z.difference::text AS difference,
           to_char(o.since, 'YYYY-MM-DD') AS "openSince"
      FROM treasury_accounts a
     CROSS JOIN LATERAL (
       SELECT count(*) AS count, sum(c.difference) AS difference FROM daily_closings c
        WHERE c.tenant_id = a.tenant_id AND c.dossier_id = a.dossier_id AND c.account_id = a.id
          AND c.business_date = ${date}::date) z
     CROSS JOIN LATERAL (
       SELECT min(t.transaction_date) AS since FROM treasury_transactions t
        WHERE t.tenant_id = a.tenant_id AND t.dossier_id = a.dossier_id AND t.account_id = a.id
          AND t.closing_id IS NULL AND t.transaction_date <= ${date}::date
          AND (a.kind = 'CASHBOX' OR 0 <> (
            SELECT sum(CASE b.direction WHEN 'IN' THEN b.amount ELSE -b.amount END)
              FROM treasury_transactions b
             WHERE b.tenant_id = a.tenant_id AND b.dossier_id = a.dossier_id
               AND b.account_id = a.id))) o
     WHERE ${own(c, 'a')} AND a.kind IN ('CASHBOX', 'VAN_CASHBOX')
       AND (z.count > 0 OR o.since IS NOT NULL)
     ORDER BY a.kind, a.code`;
}

export interface Instalment {
  readonly id: string;
  readonly partnerId: string;
  readonly purchaseDocumentId: string | null;
  readonly dueDate: IsoDate;
  readonly amount: string;
}
/** Every instalment planned for a supplier, whatever its date. */
export const plannedPayments = (tx: TenantTx, c: Company): Promise<Instalment[]> =>
  tx.$queryRaw<Instalment[]>`
    SELECT s.id, s.partner_id AS "partnerId", s.purchase_document_id AS "purchaseDocumentId",
           to_char(s.due_date, 'YYYY-MM-DD') AS "dueDate", s.amount::text AS amount
      FROM payment_schedules s WHERE ${own(c, 's')} AND s.status = 'PLANNED'`;

export interface PartnerCard {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly wilayaCode: string | null;
}
export const partnerCards = (
  tx: TenantTx,
  c: Company,
  ids: readonly string[],
): Promise<PartnerCard[]> =>
  tx.$queryRaw<PartnerCard[]>`
    SELECT p.id, coalesce(p.trade_name, p.legal_name) AS name, p.legal_name_ar AS "nameAr",
           w.code AS "wilayaCode"
      FROM partners p LEFT JOIN wilayas w ON w.id = p.wilaya_id
     WHERE p.tenant_id = ${c.tenantId}::uuid AND p.id = ANY (${[...ids]}::uuid[])`;

export interface LowProduct {
  readonly productId: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly unit: string;
  readonly onHand: string;
  readonly minimum: string;
  /** Days of sales left, at the pace of the last thirty, returns deducted. */
  readonly daysLeft: number | null;
}
/** At or under the minimum set on the product, over all depots. Shortest cover first. */
export const lowStock = (tx: TenantTx, c: Company, today: IsoDate): Promise<LowProduct[]> =>
  tx.$queryRaw<LowProduct[]>`
    WITH low AS (
      SELECT p.id, p.name_fr, p.name_ar, p.base_unit_id, p.min_stock, coalesce(s.on_hand, 0) AS on_hand
        FROM products p
        LEFT JOIN (
          SELECT l.product_id, sum(l.quantity_on_hand) AS on_hand
            FROM stock_levels l
            JOIN warehouses w ON w.tenant_id = l.tenant_id AND w.id = l.warehouse_id
           WHERE ${own(c, 'l')} AND w.kind <> 'TRANSIT' GROUP BY l.product_id) s ON s.product_id = p.id
       WHERE p.tenant_id = ${c.tenantId}::uuid AND p.kind = 'GOODS' AND p.status = 'ACTIVE'
         AND p.min_stock > 0 AND coalesce(s.on_hand, 0) <= p.min_stock)
    SELECT low.id AS "productId", low.name_fr AS name, low.name_ar AS "nameAr", u.code AS unit,
           low.on_hand::text AS "onHand", low.min_stock::text AS minimum,
           CASE WHEN m.sold > 0 THEN greatest(floor(low.on_hand * 30 / m.sold), 0)::int END AS "daysLeft"
      FROM low
      JOIN units u ON u.tenant_id = ${c.tenantId}::uuid AND u.id = low.base_unit_id
      LEFT JOIN LATERAL (
        SELECT -sum(x.quantity) AS sold
          FROM stock_movements x
          JOIN stock_operations o ON o.tenant_id = x.tenant_id AND o.id = x.operation_id
         WHERE ${own(c, 'x')} AND x.product_id = low.id AND o.type IN ('SALE_ISSUE', 'SALE_RETURN')
           AND o.operation_date > ${addDays(today, -30)}::date) m ON true
     ORDER BY CASE WHEN m.sold > 0 THEN low.on_hand / m.sold END NULLS LAST,
              low.on_hand / low.min_stock, low.name_fr`;

export interface LotInStock {
  readonly lotId: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly lotNumber: string;
  readonly expiresOn: IsoDate;
  /** At the average cost. */
  readonly value: string;
}
/** Lots still in stock that expire on `until` or before, soonest first. */
export const expiringLots = (tx: TenantTx, c: Company, until: IsoDate): Promise<LotInStock[]> =>
  tx.$queryRaw<LotInStock[]>`
    SELECT b.id AS "lotId", p.name_fr AS name, p.name_ar AS "nameAr", b.lot_number AS "lotNumber",
           to_char(b.expiry_date, 'YYYY-MM-DD') AS "expiresOn",
           round(sum(l.quantity_on_hand) * coalesce(max(k.pmp), 0), 4)::text AS value
      FROM product_lots b
      JOIN stock_levels l ON l.tenant_id = b.tenant_id AND l.dossier_id = b.dossier_id AND l.lot_id = b.id
      JOIN products p ON p.tenant_id = b.tenant_id AND p.id = b.product_id
      LEFT JOIN product_costs k ON k.tenant_id = b.tenant_id AND k.dossier_id = b.dossier_id
           AND k.product_id = b.product_id
     WHERE ${own(c, 'b')} AND b.expiry_date <= ${until}::date
     GROUP BY b.id, p.name_fr, p.name_ar, b.lot_number, b.expiry_date
    HAVING sum(l.quantity_on_hand) > 0
     ORDER BY b.expiry_date, p.name_fr, b.id`;

export interface SaleRow {
  readonly documentId: string;
  readonly documentType: 'BL' | 'FACTURE' | 'AVOIR';
  readonly number: string;
  readonly partnerName: string;
  readonly ttc: string;
  readonly by: string | null;
  readonly marginApprovedBy: string | null;
  readonly creditApprovedBy: string | null;
  readonly corrects: string | null;
  /** The avoir cancels its invoice, or gives all of it back. */
  readonly voids: boolean;
}
export async function saleOf(tx: TenantTx, c: Company, id: string): Promise<SaleRow | null> {
  const [row] = await tx.$queryRaw<SaleRow[]>`
    SELECT d.id AS "documentId", d.type::text AS "documentType", d.number,
           coalesce(p.trade_name, p.legal_name) AS "partnerName", d.total_ttc::text AS ttc,
           v.full_name AS by, m.full_name AS "marginApprovedBy", o.full_name AS "creditApprovedBy",
           f.number AS corrects,
           d.type = 'AVOIR' AND (d.avoir_reason = 'CANCELLATION' OR d.avoir_kind = 'FULL') AS voids
      FROM sales_documents d
      JOIN partners p ON p.tenant_id = d.tenant_id AND p.id = d.partner_id
      LEFT JOIN users v ON v.tenant_id = d.tenant_id AND v.id = d.validated_by_id
      LEFT JOIN users m ON m.tenant_id = d.tenant_id AND m.id = d.below_margin_approved_by_id
      LEFT JOIN users o ON o.tenant_id = d.tenant_id AND o.id = d.credit_override_by_id
      LEFT JOIN sales_documents f ON f.tenant_id = d.tenant_id AND f.id = d.corrects_id
     WHERE ${own(c, 'd')} AND d.id = ${id}::uuid AND d.status = 'VALIDATED' AND d.number IS NOT NULL
       AND d.type IN ('BL', 'FACTURE', 'AVOIR')`;
  return row ?? null;
}

type LossLine = Extract<AlertFacts, { code: 'BELOW_COST' }>['data']['lines'][number];
/**
 * Lines sold for less than they cost. Bonus goods weigh on the line that earned them. A line
 * invoiced from a delivery note counts only when its price went down since. Goods whose cost
 * is not known yet, sold from a van, are left out: the event that brings the cost asks again.
 */
export const linesBelowCost = (tx: TenantTx, c: Company, documentId: string): Promise<LossLine[]> =>
  tx.$queryRaw<LossLine[]>`
    WITH lines AS (
      SELECT coalesce(l.free_for_line_id, l.id) AS paid_id, l.id, l.line_ht,
             coalesce(l.unit_cost * l.quantity, (
               SELECT abs(sum(k.value)) FROM stock_movements m
                 JOIN stock_movements k ON k.tenant_id = m.tenant_id AND k.cost_of_id = m.id
                WHERE m.tenant_id = l.tenant_id AND m.sales_line_id = l.id)) AS cost
        FROM sales_document_lines l
       WHERE ${own(c, 'l')} AND l.document_id = ${documentId}::uuid AND l.product_id IS NOT NULL),
    paid AS (
      SELECT paid_id, sum(line_ht) AS ht, sum(cost) AS cost FROM lines
       GROUP BY paid_id HAVING bool_and(cost IS NOT NULL) AND sum(line_ht) < sum(cost))
    SELECT p.name_fr AS name, p.name_ar AS "nameAr", round(paid.cost - paid.ht, 4)::text AS loss
      FROM paid
      JOIN sales_document_lines l ON l.tenant_id = ${c.tenantId}::uuid AND l.id = paid.paid_id
      JOIN products p ON p.tenant_id = l.tenant_id AND p.id = l.product_id
     WHERE l.quantity > 0 AND NOT EXISTS (
       SELECT 1 FROM sales_line_links k
         JOIN sales_document_lines s ON s.tenant_id = k.tenant_id AND s.id = k.source_line_id
         JOIN sales_documents b ON b.tenant_id = s.tenant_id AND b.id = s.document_id
        WHERE k.tenant_id = l.tenant_id AND k.target_line_id = l.id AND b.type = 'BL'
          AND s.quantity > 0 AND l.line_ht / l.quantity >= s.line_ht / s.quantity - 0.01)
     ORDER BY paid.cost - paid.ht DESC`;

export async function salesDocumentOf(
  tx: TenantTx,
  c: Company,
  operationId: string,
): Promise<string | null> {
  const row = await tx.stockOperation.findFirst({
    where: { id: operationId, dossierId: c.dossierId },
    select: { salesDocumentId: true },
  });
  return row?.salesDocumentId ?? null;
}

/** Something was sold, or money moved. A day off sends no digest. */
export async function hadActivity(tx: TenantTx, c: Company, date: IsoDate): Promise<boolean> {
  const [row] = await tx.$queryRaw<{ active: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM sales_documents d WHERE ${own(c, 'd')} AND d.status = 'VALIDATED'
                      AND d.type IN ('BL', 'FACTURE', 'AVOIR') AND d.issue_date = ${date}::date)
        OR EXISTS (SELECT 1 FROM treasury_transactions t WHERE ${own(c, 't')}
                      AND t.transaction_date = ${date}::date) AS active`;
  return row?.active ?? false;
}
