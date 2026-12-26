import { Prisma, type TenantTx } from '../../platform/database/index.js';
import { D, type Decimal } from './domain/amounts.js';
import type { Company } from './repository.js';

/**
 * Sums over posted lines. Everything stays in `numeric` inside PostgreSQL and leaves as text,
 * so no figure passes through a JavaScript number.
 *
 * Buckets: `MOVE` is a movement of the range. `OPEN` came before it, or is the opening entry.
 * `PRIOR` is income and expense of earlier years that were not closed yet: a report shows
 * them as a result waiting on account 12.
 */
export interface Range {
  readonly from: string;
  readonly to: string;
  readonly yearStart: string;
}
export type Bucket = 'OPEN' | 'PRIOR' | 'MOVE';
export interface BalanceRow {
  readonly account_id: string;
  readonly code: string;
  readonly partner_id: string | null;
  readonly bucket: Bucket;
  readonly debit: string;
  readonly credit: string;
}

/** The last opening entry holds everything before it, so older lines must not be added. */
const sinceOpening = (c: Company, date: string) => Prisma.sql`
  e.entry_date >= coalesce((
    SELECT max(o.entry_date) FROM journal_entries o
     WHERE o.tenant_id = ${c.tenantId}::uuid AND o.dossier_id = ${c.dossierId}::uuid
       AND o.status = 'POSTED' AND o.source = 'OPENING' AND o.entry_date <= ${date}::date
  ), '-infinity'::date)`;

const bucketOf = (r: Range) => Prisma.sql`
  CASE WHEN e.source <> 'OPENING' AND e.entry_date >= ${r.from}::date THEN 'MOVE'
       WHEN a.code >= '6' AND e.entry_date < ${r.yearStart}::date THEN 'PRIOR'
       ELSE 'OPEN' END`;

const postedLines = (c: Company) => Prisma.sql`
  journal_entry_lines l
  JOIN journal_entries e ON e.tenant_id = l.tenant_id AND e.dossier_id = l.dossier_id AND e.id = l.entry_id
  JOIN gl_accounts a ON a.tenant_id = l.tenant_id AND a.dossier_id = l.dossier_id AND a.id = l.account_id
 WHERE e.tenant_id = ${c.tenantId}::uuid AND e.dossier_id = ${c.dossierId}::uuid AND e.status = 'POSTED'`;

export const balances = (
  tx: TenantTx,
  c: Company,
  r: Range,
  filter: { readonly byPartner?: boolean; readonly code?: string } = {},
): Promise<BalanceRow[]> => {
  const partner = filter.byPartner ? Prisma.sql`l.partner_id` : Prisma.sql`NULL::uuid`;
  return tx.$queryRaw`
    SELECT account_id, code, partner_id, bucket,
           sum(debit)::numeric(24,4)::text AS debit, sum(credit)::numeric(24,4)::text AS credit
      FROM (
        SELECT a.id AS account_id, a.code, ${partner} AS partner_id, ${bucketOf(r)} AS bucket, l.debit, l.credit
          FROM ${postedLines(c)}
           AND e.entry_date <= ${r.to}::date AND ${sinceOpening(c, r.from)}
           ${filter.code ? Prisma.sql`AND starts_with(a.code, ${filter.code})` : Prisma.empty}
      ) x
     GROUP BY account_id, code, partner_id, bucket
     ORDER BY code`;
};

/** Movements by journal, read from the entries and not from the accounts. */
export const journalTotals = (
  tx: TenantTx,
  c: Company,
  range: { readonly from: string; readonly to: string },
): Promise<{ code: string; month: string; debit: string; credit: string; entries: bigint }[]> =>
  tx.$queryRaw`
    SELECT j.code, to_char(e.entry_date, 'YYYY-MM') AS month,
           sum(l.debit)::numeric(24,4)::text AS debit, sum(l.credit)::numeric(24,4)::text AS credit,
           count(DISTINCT e.id) AS entries
      FROM journal_entries e
      JOIN journals j ON j.tenant_id = e.tenant_id AND j.id = e.journal_id
      JOIN journal_entry_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
     WHERE e.tenant_id = ${c.tenantId}::uuid AND e.dossier_id = ${c.dossierId}::uuid
       AND e.status = 'POSTED' AND e.source <> 'OPENING'
       AND e.entry_date BETWEEN ${range.from}::date AND ${range.to}::date
     GROUP BY 1, 2 ORDER BY 2, 1`;

// Lines, one by one -------------------------------------------------------------------

export interface LineRow {
  readonly id: string;
  readonly entry_id: string;
  readonly line_no: number;
  readonly entry_date: string;
  readonly journal_code: string;
  readonly period_start: string;
  readonly entry_no: bigint;
  readonly reference: string | null;
  readonly label: string;
  readonly code: string;
  readonly name_fr: string;
  readonly partner_id: string | null;
  readonly debit: string;
  readonly credit: string;
  readonly due_date: string | null;
  readonly document_date: string | null;
  readonly letter: string | null;
  readonly group_id: string | null;
  readonly is_balanced: boolean | null;
}
export interface LineKey {
  readonly date: string;
  readonly entryId: string;
  readonly lineNo: number;
}
const lineColumns = Prisma.sql`
  l.id, l.entry_id, l.line_no, e.entry_date::text AS entry_date, j.code AS journal_code,
  p.starts_on::text AS period_start, e.entry_no, e.reference, coalesce(l.label, e.label) AS label,
  a.code, a.name_fr, l.partner_id, l.debit::text AS debit, l.credit::text AS credit,
  l.due_date::text AS due_date, e.document_date::text AS document_date,
  g.code AS letter, g.id AS group_id, g.is_balanced`;
const lineTables = (c: Company) => Prisma.sql`
  journal_entry_lines l
  JOIN journal_entries e ON e.tenant_id = l.tenant_id AND e.dossier_id = l.dossier_id AND e.id = l.entry_id
  JOIN journals j ON j.tenant_id = e.tenant_id AND j.id = e.journal_id
  JOIN accounting_periods p ON p.tenant_id = e.tenant_id AND p.id = e.period_id
  JOIN gl_accounts a ON a.tenant_id = l.tenant_id AND a.dossier_id = l.dossier_id AND a.id = l.account_id
  LEFT JOIN lettrage_lines m ON m.tenant_id = l.tenant_id AND m.dossier_id = l.dossier_id AND m.entry_line_id = l.id
  LEFT JOIN lettrage_groups g ON g.tenant_id = m.tenant_id AND g.id = m.group_id
 WHERE e.tenant_id = ${c.tenantId}::uuid AND e.dossier_id = ${c.dossierId}::uuid AND e.status = 'POSTED'`;
const afterKey = (key: LineKey | undefined) =>
  key
    ? Prisma.sql`AND (entry_date, entry_id, line_no) > (${key.date}, ${key.entryId}::uuid, ${key.lineNo}::int)`
    : Prisma.empty;

/** Movements of an account and of the ones below it, with the running total of the range. */
export const ledgerLines = (
  tx: TenantTx,
  c: Company,
  f: {
    readonly code: string;
    readonly from: string;
    readonly to: string;
    readonly partnerId?: string | undefined;
    readonly after?: LineKey | undefined;
    readonly limit: number;
  },
): Promise<(LineRow & { readonly running: string })[]> => tx.$queryRaw`
  SELECT * FROM (
    SELECT ${lineColumns},
           (sum(l.debit - l.credit) OVER (ORDER BY e.entry_date, l.entry_id, l.line_no))::numeric(24,4)::text AS running
      FROM ${lineTables(c)}
       AND e.source <> 'OPENING' AND e.entry_date BETWEEN ${f.from}::date AND ${f.to}::date
       AND starts_with(a.code, ${f.code})
       ${f.partnerId ? Prisma.sql`AND l.partner_id = ${f.partnerId}::uuid` : Prisma.empty}
  ) x
  WHERE true ${afterKey(f.after)}
  ORDER BY entry_date, entry_id, line_no LIMIT ${f.limit}`;

/** Every posted line of a range, opening entry included, for the entries file. */
export const exportLines = (
  tx: TenantTx,
  c: Company,
  range: { readonly from: string; readonly to: string },
  order: 'JOURNAL' | 'ACCOUNT',
): Promise<LineRow[]> => tx.$queryRaw`
  SELECT ${lineColumns} FROM ${lineTables(c)}
     AND e.entry_date BETWEEN ${range.from}::date AND ${range.to}::date
   ORDER BY ${order === 'JOURNAL' ? Prisma.sql`p.starts_on, j.code, e.entry_no, l.line_no` : Prisma.sql`a.code, e.entry_date, l.entry_id, l.line_no`}`;

/** Lines that can be matched. A line of a closed year continues in the opening entry. */
export const matchableLines = (
  tx: TenantTx,
  c: Company,
  f: {
    readonly accountId: string;
    /** Null: lines that name nobody. Undefined: everyone. */
    readonly partnerId: string | null | undefined;
    readonly view: 'open' | 'matched';
    readonly after?: LineKey | undefined;
    readonly limit: number;
  },
): Promise<LineRow[]> => tx.$queryRaw`
  SELECT * FROM (
    SELECT ${lineColumns} FROM ${lineTables(c)}
       AND l.account_id = ${f.accountId}::uuid
       ${f.partnerId === undefined ? Prisma.empty : f.partnerId === null ? Prisma.sql`AND l.partner_id IS NULL` : Prisma.sql`AND l.partner_id = ${f.partnerId}::uuid`}
       AND ${f.view === 'open' ? Prisma.sql`(g.id IS NULL OR NOT g.is_balanced) AND ${sinceOpening(c, '9999-12-31')}` : Prisma.sql`g.is_balanced`}
  ) x
  WHERE true ${afterKey(f.after)}
  ORDER BY entry_date, entry_id, line_no LIMIT ${f.limit}`;

export const linesById = (tx: TenantTx, c: Company, ids: readonly string[]): Promise<LineRow[]> =>
  tx.$queryRaw`SELECT ${lineColumns} FROM ${lineTables(c)} AND l.id = ANY(${ids}::uuid[])`;
export const linesOfGroups = (
  tx: TenantTx,
  c: Company,
  groupIds: readonly string[],
): Promise<LineRow[]> =>
  tx.$queryRaw`SELECT ${lineColumns} FROM ${lineTables(c)} AND g.id = ANY(${groupIds}::uuid[])`;

export const openPartners = (
  tx: TenantTx,
  c: Company,
  accountId: string,
): Promise<{ partner_id: string | null; lines: bigint; balance: string; oldest: string }[]> =>
  tx.$queryRaw`
    SELECT l.partner_id, count(*) AS lines, sum(l.debit - l.credit)::numeric(24,4)::text AS balance,
           min(e.entry_date)::text AS oldest
      FROM ${lineTables(c)}
       AND l.account_id = ${accountId}::uuid AND (g.id IS NULL OR NOT g.is_balanced)
       AND ${sinceOpening(c, '9999-12-31')}
     GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1000`;

/**
 * What a closed year hands over line by line: everything not matched inside the year, for
 * the accounts that are matched. The other accounts only hand over their balance.
 */
export const linesToCarry = (
  tx: TenantTx,
  c: Company,
  year: { readonly startsOn: string; readonly endsOn: string },
): Promise<(LineRow & { readonly account_id: string })[]> => tx.$queryRaw`
  SELECT ${lineColumns}, l.account_id FROM ${lineTables(c)}
     AND a.is_reconcilable AND a.code < '6'
     AND e.entry_date <= ${year.endsOn}::date AND ${sinceOpening(c, year.startsOn)}
     AND (g.id IS NULL OR NOT g.is_balanced OR EXISTS (
       SELECT 1 FROM lettrage_lines om
         JOIN journal_entry_lines ol ON ol.tenant_id = om.tenant_id AND ol.id = om.entry_line_id
         JOIN journal_entries oe ON oe.tenant_id = ol.tenant_id AND oe.id = ol.entry_id
        WHERE om.tenant_id = g.tenant_id AND om.group_id = g.id AND oe.entry_date > ${year.endsOn}::date))
   ORDER BY a.code, l.partner_id, e.entry_date, l.entry_id, l.line_no`;

// Periods -----------------------------------------------------------------------------

export interface PeriodFigures {
  readonly id: string;
  readonly entries: bigint;
  readonly drafts: bigint;
  readonly waiting: bigint;
  readonly debit: string;
}
export const periodFigures = (tx: TenantTx, c: Company): Promise<PeriodFigures[]> => tx.$queryRaw`
  SELECT p.id,
         (SELECT count(*) FROM journal_entries e WHERE e.tenant_id = p.tenant_id AND e.dossier_id = p.dossier_id
             AND e.period_id = p.id AND e.status = 'POSTED') AS entries,
         (SELECT count(*) FROM journal_entries e WHERE e.tenant_id = p.tenant_id AND e.dossier_id = p.dossier_id
             AND e.period_id = p.id AND e.status = 'DRAFT') AS drafts,
         (SELECT count(*) FROM accounting_facts f WHERE f.tenant_id = p.tenant_id AND f.dossier_id = p.dossier_id
             AND f.status IN ('PENDING', 'FAILED') AND f.fact_date BETWEEN p.starts_on AND p.ends_on) AS waiting,
         (SELECT coalesce(sum(l.debit), 0)::numeric(24,4)::text FROM journal_entries e
            JOIN journal_entry_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
           WHERE e.tenant_id = p.tenant_id AND e.dossier_id = p.dossier_id AND e.period_id = p.id
             AND e.status = 'POSTED') AS debit
    FROM accounting_periods p
   WHERE p.tenant_id = ${c.tenantId}::uuid AND p.dossier_id = ${c.dossierId}::uuid`;

/**
 * Expenses on 631 since the month of the first payroll: that payroll already counted the wages.
 * Null while no payroll is posted, because then the expense is the only record of them.
 */
export async function wagesPaidAsExpense(
  tx: TenantTx,
  c: Company,
  range: { readonly from: string; readonly to: string },
): Promise<string | null> {
  const rows = await tx.$queryRaw<{ amount: string | null }[]>`
    WITH payroll AS (
      SELECT date_trunc('month', min(entry_date))::date AS since FROM journal_entries
       WHERE tenant_id = ${c.tenantId}::uuid AND dossier_id = ${c.dossierId}::uuid
         AND source = 'PAYROLL_RUN' AND status = 'POSTED' AND entry_date <= ${range.to}::date)
    SELECT CASE WHEN p.since IS NOT NULL THEN (
      SELECT coalesce(sum(l.debit - l.credit), 0)::text
        FROM journal_entries e
        JOIN journal_entry_lines l ON l.tenant_id = e.tenant_id
         AND l.dossier_id = e.dossier_id AND l.entry_id = e.id
        JOIN gl_accounts a ON a.tenant_id = l.tenant_id
         AND a.dossier_id = l.dossier_id AND a.id = l.account_id
        LEFT JOIN journal_entries undone ON undone.tenant_id = e.tenant_id
         AND undone.dossier_id = e.dossier_id AND undone.id = e.reverses_id
       WHERE e.tenant_id = ${c.tenantId}::uuid AND e.dossier_id = ${c.dossierId}::uuid
         AND e.status = 'POSTED' AND a.code LIKE '631%'
         AND 'TREASURY_TRANSACTION' IN (e.source, undone.source)
         AND e.entry_date BETWEEN greatest(p.since, ${range.from}::date) AND ${range.to}::date
    ) END AS amount FROM payroll p`;
  return rows[0]?.amount ?? null;
}

/**
 * The most that rounding each stock operation to the centime can have moved the accounts away
 * from the exact value: 30 takes the value, 380 also what a correction puts on goods sold.
 * It is at most half a centime for each operation.
 */
export async function stockRounding(
  tx: TenantTx,
  c: Company,
  asOf: string,
): Promise<{ readonly stock: Decimal; readonly transit: Decimal }> {
  const rows = await tx.$queryRaw<{ value: string; sold: string }[]>`
    SELECT coalesce(sum(abs(value - round(value, 2))), 0)::text AS value,
           coalesce(sum(abs(sold - round(sold, 2))), 0)::text AS sold
      FROM (SELECT (payload->>'value')::numeric AS value, (payload->>'soldValue')::numeric AS sold
              FROM accounting_facts
             WHERE tenant_id = ${c.tenantId}::uuid AND dossier_id = ${c.dossierId}::uuid
               AND event_type = 'inventory.operation.validated.v1' AND status = 'POSTED'
               AND fact_date <= ${asOf}::date) f`;
  const stock = D(rows[0]?.value ?? '0');
  return { stock, transit: stock.plus(D(rows[0]?.sold ?? '0')) };
}
