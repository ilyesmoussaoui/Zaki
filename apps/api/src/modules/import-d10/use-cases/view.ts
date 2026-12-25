import type { api } from '@zaki/contracts';
import { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import {
  D,
  dateOrNull,
  dateText,
  round4,
  text4,
  text8,
  ZERO,
  type Exact,
} from '../../catalog-colisage/index.js';
import type { OpenItem } from '../../partners/index.js';
import { gap, inDinars, landedCost, total, type LandedCost } from '../domain/landed-cost.js';
import type { ImportDeps } from '../ports.js';
import * as repo from '../repository.js';

type View = z.input<typeof api.importFile>;
type Summary = z.input<typeof api.importFileSummary>;

const text = (value: { toFixed(): string }): string => text4(D(value));
const textOrNull = (value: { toFixed(): string } | null) => (value ? text(value) : null);
const ratio = (landed: Exact, goods: Exact) =>
  goods.isZero() ? null : text4(round4(landed.div(goods)));

type ChargeKind = View['chargeDocuments'][number]['charges'][number]['kind'];
function kindOf({ kind }: repo.ChargeRow): ChargeKind {
  if (kind === 'CUSTOMS_TVA') throw new Error('Import TVA is a tax of its paper, not a charge');
  return kind;
}

/** Charges that enter the cost. A cancelled paper adds nothing any more. */
export const capitalised = (file: repo.FileRow) =>
  file.importChargeDocuments
    .filter((document) => document.status !== 'CANCELLED')
    .flatMap((document) =>
      document.importCharges
        .filter((charge) => charge.isCapitalised)
        .map((charge) => ({ charge, isEstimated: document.status === 'ESTIMATE' })),
    );

/** Every line of the file, with its price in dinars. */
export const goodsOf = (file: repo.FileRow) =>
  file.importInvoices.flatMap((invoice) => {
    const lines = invoice.importInvoiceLines;
    const values = inDinars(
      lines.map((line) => D(line.amountForeign)),
      D(invoice.exchangeRate),
    );
    return lines.map((line, index) => ({ invoice, line, value: values[index] ?? ZERO }));
  });

export function costOf(file: repo.FileRow): LandedCost {
  return landedCost(
    goodsOf(file).map(({ line, value }) => ({
      id: line.id,
      quantity: D(line.quantity),
      value,
      weight: line.netWeightKg && D(line.netWeightKg),
      volume: line.volumeM3 && D(line.volumeM3),
    })),
    capitalised(file).map(({ charge }) => ({
      id: charge.id,
      amount: D(charge.amountDzd),
      key: charge.allocationKey,
    })),
  );
}

/** What stock lacks, line by line. Empty before the reception, or while a measure is missing. */
export const gapsOf = (file: repo.FileRow, cost: LandedCost) =>
  goodsOf(file).flatMap(({ line }) => {
    const own = cost.lines.get(line.id);
    if (!own || !line.bookedCost) return [];
    const booked = D(line.bookedCost);
    const amount = gap({ quantity: D(line.quantity), landed: own.landed, booked });
    return amount.isZero() ? [] : [{ line, booked, amount }];
  });

export function summary(row: repo.SummaryRow): Summary {
  const goodsDzd = total(row.importInvoices.map((invoice) => D(invoice.amountDzd)));
  const chargesDzd = total(
    row.importChargeDocuments.flatMap((document) =>
      document.importCharges.map((charge) => D(charge.amountDzd)),
    ),
  );
  const landed = goodsDzd.plus(chargesDzd);
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    supplierId: row.partnerId,
    supplierName: row.partner.legalName,
    incoterm: row.incoterm,
    currencyCode: row.currencyCode,
    d10Number: row.d10Number,
    arrivedOn: dateOrNull(row.arrivedOn),
    receivedOn: dateOrNull(row.receivedOn),
    goodsForeign: text4(total(row.importInvoices.map((invoice) => D(invoice.amountForeign)))),
    goodsDzd: text4(goodsDzd),
    chargesDzd: text4(chargesDzd),
    landedDzd: text4(landed),
    coefficient: ratio(landed, goodsDzd),
    estimateCount: row.importChargeDocuments.filter((d) => d.status === 'ESTIMATE').length,
    createdAt: row.createdAt.toISOString(),
    version: row.version,
  };
}

/** Payments to this supplier that settle nothing yet, oldest first. */
export const freePayments = (items: readonly OpenItem[]) =>
  items.filter((item) => item.kind === 'PAYMENT' && D(item.remaining).lt(0));

export async function view(
  deps: ImportDeps,
  tx: TenantTx,
  at: DossierContext,
  id: string,
): Promise<View> {
  const file = await repo.readFile(tx, at.dossierId, id);
  const active = file.importChargeDocuments.filter((document) => document.status !== 'CANCELLED');
  const cost = costOf(file);
  const values = new Map(goodsOf(file).map(({ line, value }) => [line.id, value]));
  const gaps = gapsOf(file, cost);
  const isReceived = file.importInvoices.some((invoice) => invoice.purchaseDocumentId);
  const open = isReceived
    ? await deps.partners.ledger.openItems(tx, at, { partnerId: file.partnerId, side: 'SUPPLIER' })
    : [];
  const unallocated = total(freePayments(open).map((item) => D(item.remaining).neg()));

  const line = (row: repo.LineRow): View['invoices'][number]['lines'][number] => {
    const own = cost.lines.get(row.id);
    return {
      id: row.id,
      lineNo: row.lineNo,
      productId: row.productId,
      sku: row.product.sku,
      nameFr: row.product.nameFr,
      nameAr: row.product.nameAr,
      hsCode: row.hsCode,
      packagingId: row.packagingId,
      packagingNameFr: row.packaging?.nameFr ?? null,
      packagingNameAr: row.packaging?.nameAr ?? null,
      packagingQuantity: text(row.packagingQuantity),
      quantity: text(row.quantity),
      baseUnit: row.product.baseUnit.code,
      unitPriceForeign: text(row.unitPriceForeign),
      amountForeign: text(row.amountForeign),
      amountDzd: text4(values.get(row.id) ?? ZERO),
      weightKg: textOrNull(row.netWeightKg),
      volumeM3: textOrNull(row.volumeM3),
      tracksLots: row.product.tracksLots,
      lotNumber: row.lotNumber,
      productionDate: dateOrNull(row.productionDate),
      expiryDate: dateOrNull(row.expiryDate),
      chargesDzd: own ? text4(own.charges) : null,
      landedDzd: own ? text4(own.landed) : null,
      landedUnitCost: own ? text4(own.unitCost) : null,
      coefficient: own?.coefficient ? text4(own.coefficient) : null,
    };
  };

  const kinds = new Map<ChargeKind, { amount: Exact; isEstimated: boolean }>();
  for (const { charge, isEstimated } of capitalised(file)) {
    const kind = kindOf(charge);
    const known = kinds.get(kind);
    kinds.set(kind, {
      amount: (known?.amount ?? ZERO).plus(D(charge.amountDzd)),
      isEstimated: isEstimated || known?.isEstimated === true,
    });
  }

  return {
    ...summary({
      ...file,
      importChargeDocuments: active.map((document) => ({
        status: document.status,
        importCharges: document.importCharges.filter((charge) => charge.isCapitalised),
      })),
    }),
    warehouseId: file.warehouseId,
    domiciliationNo: file.domiciliationNo,
    bankName: file.bankName,
    d10Date: dateOrNull(file.d10Date),
    customsOffice: file.customsOffice,
    customsRate: file.customsRate && text8(D(file.customsRate)),
    billOfLading: file.billOfLading,
    containerNumbers: z.array(z.string()).parse(file.containerNumbers),
    originCountry: file.originCountry,
    shippedOn: dateOrNull(file.shippedOn),
    clearedOn: dateOrNull(file.clearedOn),
    notes: file.notes,
    invoices: file.importInvoices.map((invoice) => ({
      id: invoice.id,
      number: invoice.number,
      invoiceDate: dateText(invoice.invoiceDate),
      dueDate: dateOrNull(invoice.dueDate),
      currencyCode: invoice.currencyCode,
      exchangeRate: text8(D(invoice.exchangeRate)),
      amountForeign: text(invoice.amountForeign),
      amountDzd: text(invoice.amountDzd),
      fileId: invoice.fileId,
      purchaseDocumentId: invoice.purchaseDocumentId,
      purchaseNumber: invoice.purchaseDocument?.number ?? null,
      payment: invoice.purchaseDocumentId
        ? {
            remaining:
              open.find((item) => item.purchaseDocumentId === invoice.purchaseDocumentId)
                ?.remaining ?? '0.0000',
            unallocated: text4(unallocated),
            exchangeDifference: textOrNull(invoice.exchangeDifference),
          }
        : null,
      lines: invoice.importInvoiceLines.map(line),
    })),
    chargeDocuments: file.importChargeDocuments.map(paper),
    chargesByKind: [...kinds]
      .toSorted(([, a], [, b]) => b.amount.cmp(a.amount))
      .map(([kind, { amount, isEstimated }]) => ({ kind, amount: text4(amount), isEstimated })),
    missingMeasures: [...cost.missing],
    toCarry: text4(total(gaps.map((item) => item.amount))),
    needsCarrying: gaps.length > 0,
    costings: file.importCostings.map((row) => ({
      id: row.id,
      costedOn: dateText(row.costedOn),
      by: row.user?.fullName ?? null,
      totalCost: text(row.totalCost),
      stockPart: text(row.stockPart),
      soldPart: text(row.soldPart),
    })),
  };
}

function paper(row: repo.ChargeDocumentRow): View['chargeDocuments'][number] {
  // The TVA we cannot recover is already in the TVA the paper prints.
  const printed = row.importCharges.filter((charge) => charge.kind !== 'TVA_NOT_RECOVERED');
  const totalHt = total(printed.map((charge) => D(charge.amountDzd)));
  const totalTva = total(row.importChargeTaxes.map((tax) => D(tax.tvaAmount)));
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    partnerId: row.partnerId,
    partnerName: row.partner?.legalName ?? null,
    number: row.number,
    documentDate: dateOrNull(row.documentDate),
    dueDate: dateOrNull(row.dueDate),
    currencyCode: row.currencyCode,
    exchangeRate: text8(D(row.exchangeRate)),
    charges: row.importCharges.map((charge) => ({
      id: charge.id,
      kind: kindOf(charge),
      label: charge.label,
      amountForeign: text(charge.amountForeign),
      amountDzd: text(charge.amountDzd),
      tvaCode: charge.tvaCode,
      isCapitalised: charge.isCapitalised,
      allocationKey: charge.allocationKey,
    })),
    taxes: row.importChargeTaxes.map((tax) => ({
      tvaCode: tax.tvaCode,
      baseHt: text(tax.baseHt),
      tvaAmount: text(tax.tvaAmount),
    })),
    totalHt: text4(totalHt),
    totalTva: text4(totalTva),
    totalTtc: text4(totalHt.plus(totalTva)),
    purchaseDocumentId: row.purchaseDocumentId,
    purchaseNumber: row.purchaseDocument?.number ?? null,
  };
}
