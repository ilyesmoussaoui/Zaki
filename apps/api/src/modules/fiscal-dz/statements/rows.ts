import { normaliseIdentifier } from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { fromDbDate, toDbDate, type IsoDate } from '../domain/dates.js';
import {
  issuesOf,
  sharedNifs,
  type Background,
  type Issue,
  type StatementKind,
  type StatementRow,
} from '../domain/statement-checks.js';
import type { ClientDirectory } from '../ports.js';

export interface CheckedRow extends StatementRow {
  readonly lineNo: number;
  readonly issues: readonly Issue[];
}
export interface Period {
  readonly dossierId: string;
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly now: Date;
}

interface AnnualRow {
  readonly partner_id: string | null;
  readonly name: string | null;
  readonly nif: string | null;
  readonly rc: string | null;
  readonly ai: string | null;
  readonly address: string | null;
  readonly nifs: (string | null)[];
  readonly rcs: (string | null)[];
  readonly ht: Prisma.Decimal;
  readonly tva: Prisma.Decimal;
}

const different = (printed: readonly (string | null)[], today: string | null) =>
  today !== null &&
  printed.some((v) => v !== null && normaliseIdentifier(v) !== normaliseIdentifier(today));

/** One row per client over the year of the sales, with the identity known today. */
async function annualRows(
  tx: TenantTx,
  period: Period,
  clients: ClientDirectory,
): Promise<{ row: StatementRow; background: Background }[]> {
  const rows = await tx.$queryRaw<AnnualRow[]>`
    SELECT partner_id,
           (array_agg(partner_name ORDER BY id DESC))[1] AS name,
           (array_agg(partner_nif ORDER BY id DESC))[1] AS nif,
           (array_agg(partner_rc ORDER BY id DESC))[1] AS rc,
           (array_agg(partner_ai ORDER BY id DESC))[1] AS ai,
           (array_agg(partner_address ORDER BY id DESC))[1] AS address,
           array_agg(DISTINCT partner_nif) AS nifs,
           array_agg(DISTINCT partner_rc) AS rcs,
           sum(base_ht) AS ht, sum(tax_amount) AS tva
      FROM tax_entries
     WHERE dossier_id = ${period.dossierId}::uuid AND kind = 'TVA_COLLECTED' AND is_wholesale
       AND tax_point_date BETWEEN ${toDbDate(period.from)}::date AND ${toDbDate(period.to)}::date
     GROUP BY partner_id
     ORDER BY sum(base_ht) DESC, partner_id`;
  const known = await clients(
    tx,
    rows.flatMap((r) => (r.partner_id ? [r.partner_id] : [])),
    period.now,
  );
  return rows.map((r) => {
    const today = r.partner_id ? known.get(r.partner_id) : undefined;
    const row: StatementRow = {
      partnerId: r.partner_id,
      name: today?.name ?? r.name ?? '',
      nif: today ? today.nif : r.nif,
      rc: today ? today.rc : r.rc,
      ai: today ? today.ai : r.ai,
      address: today ? today.address : r.address,
      dgiRegistrationNo: null,
      documentNumber: null,
      documentDate: null,
      ht: r.ht.toFixed(4),
      tva: r.tva.toFixed(4),
    };
    return {
      row,
      background: {
        nifState: today?.nifState ?? 'UNVERIFIED',
        rcState: today?.rcState ?? 'UNVERIFIED',
        identityChanged: different(r.nifs, row.nif) || different(r.rcs, row.rc),
      },
    };
  });
}

interface InvoiceRow extends Omit<AnnualRow, 'nifs' | 'rcs'> {
  readonly dgi: string | null;
  readonly number: string | null;
  readonly date: Date | null;
}

/**
 * One row per invoice declared in the month, with the identity printed on it. The month is
 * the one of the G50, so the two always tell the same story. TVA paid to customs is deducted on
 * the declaration, not on a supplier's invoice, so it is on no supplier statement.
 */
async function invoiceRows(
  tx: TenantTx,
  period: Period,
  kind: 'CLIENT_MONTHLY' | 'SUPPLIER_MONTHLY',
): Promise<StatementRow[]> {
  const isSale = kind === 'CLIENT_MONTHLY';
  const rows = await tx.$queryRaw<InvoiceRow[]>`
    SELECT partner_id, partner_name AS name, partner_nif AS nif, partner_rc AS rc,
           partner_ai AS ai, partner_address AS address, partner_dgi_registration_no AS dgi,
           document_number AS number, document_date AS date,
           sum(base_ht) AS ht, sum(tax_amount) AS tva
      FROM tax_entries
     WHERE dossier_id = ${period.dossierId}::uuid
       AND declared_period = ${toDbDate(period.from)}::date
       AND ((${isSale} AND kind = 'TVA_COLLECTED' AND is_wholesale)
         OR (NOT ${isSale} AND kind = 'TVA_DEDUCTIBLE' AND is_deductible
             AND source <> 'IMPORT_CHARGE'))
     GROUP BY source, source_id, 1, 2, 3, 4, 5, 6, 7, 8, 9
     ORDER BY document_date, document_number, source_id`;
  return rows.map((r) => ({
    partnerId: r.partner_id,
    name: r.name ?? '',
    nif: r.nif,
    rc: r.rc,
    ai: r.ai,
    address: r.address,
    dgiRegistrationNo: r.dgi,
    documentNumber: r.number,
    documentDate: r.date && fromDbDate(r.date),
    ht: r.ht.toFixed(4),
    tva: r.tva.toFixed(4),
  }));
}

/** The statement as the entries tell it now, checked line by line. */
export async function liveRows(
  tx: TenantTx,
  kind: StatementKind,
  period: Period,
  clients: ClientDirectory,
): Promise<CheckedRow[]> {
  const found: { row: StatementRow; background: Background | null }[] =
    kind === 'CLIENT_ANNUAL_ETAT_104'
      ? await annualRows(tx, period, clients)
      : (await invoiceRows(tx, period, kind)).map((row) => ({ row, background: null }));
  const shared =
    kind === 'CLIENT_ANNUAL_ETAT_104' ? sharedNifs(found.map((f) => f.row)) : new Set<string>();
  return found.map(({ row, background }, i) => ({
    ...row,
    lineNo: i + 1,
    issues: issuesOf(kind, row, background, shared),
  }));
}
