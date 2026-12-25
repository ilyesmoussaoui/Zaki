import { toAmount, type Amount, type TaxEntryKind } from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../platform/database/index.js';
import { fromDbDate, monthOf, toDbDate, yearOf, type IsoDate } from './domain/dates.js';
import { declaredPeriod, deductionRefusal, type NonDeductibleReason } from './domain/tax-point.js';
import type { DossierScope } from './ports.js';
import { requireDossier } from './repository.js';
import { rulesetById } from './rulesets.js';

/** Copied from the partner as it was on the document, never read again later. */
export interface PartnerSnapshot {
  readonly id: string | null;
  readonly name: string | null;
  readonly nif: string | null;
  readonly rc: string | null;
  readonly ai: string | null;
  readonly address: string | null;
  /** The `BP` number of the 2027 bill. */
  readonly dgiRegistrationNo?: string | null;
}

export interface NewTaxEntry {
  readonly kind: TaxEntryKind;
  readonly source: Prisma.TaxEntryUncheckedCreateInput['source'];
  /** The validated record. One entry per source, kind and line key. */
  readonly sourceId: string;
  /** Tells apart the entries of one source: `TVA19`, or `TVA19:2027-01-05` on a recap. */
  readonly lineKey?: string;
  readonly rulesetId: string;
  /** Null outside TVA. */
  readonly tvaCode?: string | null;
  readonly rate?: Amount | null;
  /** Signed: negative for an avoir. */
  readonly baseHt: Amount;
  /** Signed. */
  readonly taxAmount: Amount;
  /** Delivery, payment, or the last day of the payroll month. fiscal-dz.md, section 2.3. */
  readonly taxPointDate: IsoDate;
  readonly documentNumber?: string | null;
  readonly documentDate?: IsoDate | null;
  readonly partner?: PartnerSnapshot | null;
  /** Purchases: a reason the owner of the document knows, such as `EXEMPT_USE`. */
  readonly nonDeductibleReason?: NonDeductibleReason | null;
  readonly isCapitalGood?: boolean;
  /** Sales: false for a consumer, who is not on the client statement. */
  readonly isWholesale?: boolean;
  readonly reversesId?: string | null;
}

export interface RecordedTaxEntry {
  readonly id: string;
  readonly kind: TaxEntryKind;
  readonly declaredPeriod: IsoDate;
  readonly isLate: boolean;
  readonly isDeductible: boolean;
  readonly nonDeductibleReason: NonDeductibleReason | null;
}

/**
 * The only way into `tax_entries`, and so into the G50 and the client and supplier
 * statements. It chooses the month of declaration and decides whether TVA on a purchase may
 * be deducted. Call it in the transaction that validates the source.
 */
export async function recordTaxEntries(
  tx: TenantTx,
  scope: DossierScope,
  entries: readonly NewTaxEntry[],
): Promise<RecordedTaxEntry[]> {
  if (entries.length === 0) return [];
  const { tenantId } = scope;
  const dossierId = requireDossier(scope);
  const first = entries.map((e) => monthOf(e.taxPointDate)).reduce((a, b) => (a < b ? a : b));
  const filed = new Set(
    (
      await tx.g50Filing.findMany({
        where: { dossierId, status: 'FILED', period: { gte: toDbDate(first) } },
        select: { period: true },
      })
    ).map((f) => fromDbDate(f.period)),
  );
  const purchases = entries.filter((e) => e.kind === 'TVA_DEDUCTIBLE');
  const proratas = new Map(
    purchases.length === 0
      ? []
      : (
          await tx.dossierProrata.findMany({
            where: { dossierId, year: { in: purchases.map((e) => yearOf(e.taxPointDate)) } },
          })
        ).map((p) => [p.year, p.rate.toFixed(4)] as const),
  );

  const rows: Prisma.TaxEntryCreateManyInput[] = [];
  for (const e of entries) {
    const { original, declared, isLate } = declaredPeriod(e.taxPointDate, (m) => filed.has(m));
    const partner = e.partner ?? null;
    let refusal: NonDeductibleReason | null = null;
    let prorata: string | null = null;
    if (e.kind === 'TVA_DEDUCTIBLE') {
      const rate = proratas.get(yearOf(e.taxPointDate));
      prorata = rate === undefined || rate === '100.0000' ? null : rate;
      const { content } = await rulesetById(tx, e.rulesetId);
      refusal = deductionRefusal(
        content,
        {
          documentNumber: e.documentNumber ?? null,
          documentDate: e.documentDate ?? null,
          supplier: {
            name: partner?.name ?? null,
            nif: partner?.nif ?? null,
            address: partner?.address ?? null,
          },
          refused: e.nonDeductibleReason ?? null,
          prorata,
        },
        declared,
      );
    }
    rows.push({
      tenantId,
      dossierId,
      kind: e.kind,
      source: e.source,
      sourceId: e.sourceId,
      sourceLineKey: e.lineKey ?? e.tvaCode ?? '-',
      rulesetId: e.rulesetId,
      tvaCode: e.tvaCode ?? null,
      rate: e.rate === undefined || e.rate === null ? null : toAmount(e.rate),
      baseHt: toAmount(e.baseHt),
      taxAmount: toAmount(e.taxAmount),
      taxPointDate: toDbDate(e.taxPointDate),
      declaredPeriod: toDbDate(declared),
      originalPeriod: toDbDate(original),
      isLate,
      isDeductible: refusal === null,
      nonDeductibleReason: refusal,
      prorataRate: prorata,
      isCapitalGood: e.isCapitalGood ?? false,
      isWholesale: e.isWholesale ?? true,
      documentNumber: e.documentNumber ?? null,
      documentDate: e.documentDate ? toDbDate(e.documentDate) : null,
      partnerId: partner?.id ?? null,
      partnerName: partner?.name ?? null,
      partnerNif: partner?.nif ?? null,
      partnerRc: partner?.rc ?? null,
      partnerAi: partner?.ai ?? null,
      partnerAddress: partner?.address ?? null,
      partnerDgiRegistrationNo: partner?.dgiRegistrationNo ?? null,
      reversesId: e.reversesId ?? null,
      createdAt: scope.now,
    });
  }
  const created = await tx.taxEntry.createManyAndReturn({ data: rows });
  return created.map((row) => ({
    id: row.id,
    kind: row.kind,
    declaredPeriod: fromDbDate(row.declaredPeriod),
    isLate: row.isLate,
    isDeductible: row.isDeductible,
    nonDeductibleReason: row.nonDeductibleReason,
  }));
}
