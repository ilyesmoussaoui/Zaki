import { countedAmount, sum, toAmount, type LegalRuleset } from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../platform/database/index.js';
import { fiscalDateOf, type ValidationScope } from '../../platform/kernel/index.js';
import type { FiscalDz, NewTaxEntry, RecordedTax } from './contract.js';
import { fromDbDate, monthOf, toDbDate, yearOf, type MonthStart } from './domain/dates.js';
import { declaredPeriod, deductionRefusal, type NonDeductibleReason } from './domain/tax-point.js';
import { rulesetById, rulesetOn } from './rulesets.js';

interface Months {
  isFiled(month: MonthStart): boolean;
  /**
   * For a purchase. The months before the company came to Zaki were declared elsewhere, so an
   * old invoice found today is a catch-up, unless somebody prepares that return here.
   */
  isClosedToPurchases(month: MonthStart): boolean;
}

/** A corrective return in preparation opens its month again. */
async function returnsFrom(tx: TenantTx, dossierId: string, from: MonthStart): Promise<Months> {
  const latest = await tx.g50Filing.findMany({
    where: { dossierId, period: { gte: toDbDate(from) } },
    orderBy: [{ period: 'asc' }, { revision: 'desc' }],
    distinct: ['period'],
    select: { period: true, status: true },
  });
  const { createdAt } = await tx.dossier.findFirstOrThrow({
    where: { id: dossierId },
    select: { createdAt: true },
  });
  const arrival = monthOf(fiscalDateOf(createdAt));
  const status = new Map(latest.map((f) => [fromDbDate(f.period), f.status]));
  const isFiled = (month: MonthStart) => status.get(month) === 'FILED';
  return {
    isFiled,
    isClosedToPurchases: (month) => isFiled(month) || (month < arrival && !status.has(month)),
  };
}

const earliest = (dates: readonly string[]) => monthOf(dates.reduce((a, b) => (a < b ? a : b)));

async function yearlyProrata(tx: TenantTx, dossierId: string, years: readonly number[]) {
  if (years.length === 0) return new Map<number, string>();
  const rows = await tx.dossierProrata.findMany({
    where: { dossierId, year: { in: [...new Set(years)] } },
  });
  return new Map(rows.map((r) => [r.year, r.rate.toFixed(4)]));
}

/** The only way into `tax_entries`, and so into the G50 and the statements. */
async function recordTax(
  tx: TenantTx,
  v: ValidationScope,
  entries: readonly NewTaxEntry[],
): Promise<readonly RecordedTax[]> {
  if (entries.length === 0) return [];
  const months = await returnsFrom(tx, v.dossierId, earliest(entries.map((e) => e.taxPointDate)));
  const purchases = entries.filter((e) => e.kind === 'TVA_DEDUCTIBLE');
  const proratas = await yearlyProrata(
    tx,
    v.dossierId,
    purchases.map((e) => yearOf(e.taxPointDate)),
  );
  const rulesets = new Map<string, LegalRuleset>();
  for (const { rulesetId } of purchases) {
    if (!rulesets.has(rulesetId)) rulesets.set(rulesetId, await rulesetById(tx, rulesetId));
  }

  const rows = entries.map((e) => {
    const { original, declared, isLate } = declaredPeriod(
      e.taxPointDate,
      e.kind === 'TVA_DEDUCTIBLE' ? months.isClosedToPurchases : months.isFiled,
    );
    const { partner, document, deductible } = e;
    let refusal: NonDeductibleReason | null = null;
    let prorata: string | null = null;
    const ruleset = rulesets.get(e.rulesetId);
    if (e.kind === 'TVA_DEDUCTIBLE' && ruleset) {
      const rate =
        (deductible?.ok ? deductible.prorataRate : undefined) ??
        proratas.get(yearOf(e.taxPointDate));
      prorata = rate === undefined || rate === '100.0000' ? null : toAmount(rate);
      refusal = deductionRefusal(
        ruleset,
        {
          isImport: e.source === 'IMPORT_CHARGE',
          documentNumber: document?.number ?? null,
          documentDate: document?.date ?? null,
          supplier: {
            name: partner?.name ?? null,
            nif: partner?.nif ?? null,
            address: partner?.address ?? null,
          },
          refused: deductible && !deductible.ok ? deductible.reason : null,
          prorata,
        },
        declared,
      );
    }
    return {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      kind: e.kind,
      source: e.source,
      sourceId: e.sourceId,
      sourceLineKey: e.sourceLineKey,
      rulesetId: e.rulesetId,
      tvaCode: e.tvaCode,
      rate: e.rate === null ? null : toAmount(e.rate),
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
      documentNumber: document?.number ?? null,
      documentDate: document ? toDbDate(document.date) : null,
      partnerId: partner?.id ?? null,
      partnerName: partner?.name ?? null,
      partnerNif: partner?.nif ?? null,
      partnerRc: partner?.rc ?? null,
      partnerAi: partner?.ai ?? null,
      partnerAddress: partner?.address ?? null,
      partnerDgiRegistrationNo: partner?.dgiRegistrationNo ?? null,
      createdAt: v.now,
    } satisfies Prisma.TaxEntryCreateManyInput;
  });
  await tx.taxEntry.createMany({ data: rows });
  return rows.map((row) => ({
    sourceLineKey: row.sourceLineKey,
    isDeductible: row.isDeductible,
    nonDeductibleReason: row.nonDeductibleReason,
    deductibleAmount: toAmount(
      row.isDeductible
        ? countedAmount({
            kind: row.kind,
            rate: null,
            base: row.baseHt,
            amount: row.taxAmount,
            isLate: row.isLate,
            isDeductible: true,
            isCapitalGood: row.isCapitalGood,
            prorata: row.prorataRate,
          })
        : '0',
    ),
  }));
}

type Stored = Prisma.TaxEntryGetPayload<object>;

/** Copies who and what an entry was about onto the entry that undoes it. */
const about = (e: Stored) => ({
  tenantId: e.tenantId,
  dossierId: e.dossierId,
  tvaCode: e.tvaCode,
  rate: e.rate,
  isCapitalGood: e.isCapitalGood,
  isWholesale: e.isWholesale,
  partnerId: e.partnerId,
  partnerName: e.partnerName,
  partnerNif: e.partnerNif,
  partnerRc: e.partnerRc,
  partnerAi: e.partnerAi,
  partnerAddress: e.partnerAddress,
  partnerDgiRegistrationNo: e.partnerDgiRegistrationNo,
});

async function periodOf(tx: TenantTx, dossierId: string, date: string) {
  const { original, declared, isLate } = declaredPeriod(
    date,
    (await returnsFrom(tx, dossierId, monthOf(date))).isFiled,
  );
  return {
    taxPointDate: toDbDate(date),
    declaredPeriod: toDbDate(declared),
    originalPeriod: toDbDate(original),
    isLate,
  };
}

export const taxEntries: Pick<FiscalDz, 'recordTax' | 'regulariseCashPurchase' | 'reverseTax'> = {
  recordTax,

  async regulariseCashPurchase(tx, v, request) {
    const deducted = await tx.taxEntry.findMany({
      where: {
        dossierId: v.dossierId,
        kind: 'TVA_DEDUCTIBLE',
        source: 'PURCHASE_DOCUMENT',
        sourceId: { in: [request.purchaseDocumentId, ...(request.avoirIds ?? [])] },
        isDeductible: true,
      },
      include: {
        taxEntriesAsReverses: {
          where: { kind: 'TVA_REGULARISATION' },
          select: { taxEntriesAsReverses: { select: { id: true } } },
        },
      },
      orderBy: { id: 'asc' },
    });
    // A payment that was itself reversed no longer counts as a regularisation.
    const open = deducted.filter((e) =>
      e.taxEntriesAsReverses.every((r) => r.taxEntriesAsReverses.length > 0),
    );
    if (open.length === 0) return toAmount('0');
    const period = await periodOf(tx, v.dossierId, request.paymentDate);
    const ruleset = await rulesetOn(tx, request.paymentDate);
    const rows = open.map((e) => ({
      ...about(e),
      ...period,
      kind: 'TVA_REGULARISATION' as const,
      source: 'PAYMENT' as const,
      sourceId: request.paymentId,
      sourceLineKey: e.id,
      rulesetId: ruleset.id,
      baseHt: e.baseHt,
      taxAmount: toAmount(
        countedAmount({
          kind: 'TVA_DEDUCTIBLE',
          rate: null,
          base: e.baseHt.toFixed(4),
          amount: e.taxAmount.toFixed(4),
          isLate: e.isLate,
          isDeductible: true,
          isCapitalGood: e.isCapitalGood,
          prorata: e.prorataRate?.toFixed(4) ?? null,
        }),
      ),
      documentNumber: e.documentNumber,
      documentDate: e.documentDate,
      reversesId: e.id,
      createdAt: v.now,
    }));
    await tx.taxEntry.createMany({ data: rows });
    return toAmount(sum(rows.map((r) => r.taxAmount)));
  },

  async reverseTax(tx, v, request) {
    const entries = await tx.taxEntry.findMany({
      where: {
        dossierId: v.dossierId,
        source: request.source,
        sourceId: request.sourceId,
        taxEntriesAsReverses: { none: {} },
      },
      orderBy: { id: 'asc' },
    });
    if (entries.length === 0) return;
    const period = await periodOf(tx, v.dossierId, request.date);
    await tx.taxEntry.createMany({
      data: entries.map((e) => ({
        ...about(e),
        ...period,
        kind: e.kind,
        source: request.by.source,
        sourceId: request.by.sourceId,
        sourceLineKey: e.id,
        rulesetId: e.rulesetId,
        baseHt: e.baseHt.neg(),
        taxAmount: e.taxAmount.neg(),
        isDeductible: e.isDeductible,
        nonDeductibleReason: e.nonDeductibleReason,
        prorataRate: e.prorataRate,
        documentNumber: request.document?.number ?? e.documentNumber,
        documentDate: request.document ? toDbDate(request.document.date) : e.documentDate,
        reversesId: e.id,
        createdAt: v.now,
      })),
    });
  },
};
