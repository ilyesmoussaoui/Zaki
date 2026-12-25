import type { ChainLink, LegalParty, TourCompany, TourPlan } from '@zaki/contracts';
import {
  D,
  toAmount,
  type Amount,
  type DailyClosingRecord,
  type StampDuty,
} from '@zaki/fiscal-engine';
import type {
  PaymentReceiptPrintInput,
  SalesDocumentPrintInput,
  StockSlipPrintInput,
  ZClosingPrintInput,
} from '@zaki/print';
import type { QuoteLine } from './quote.js';
import { partyOf } from './records.js';
import type { Writer } from './writer.js';

/** Inputs of the print engine. They are kept with the day, so a reprint is the same page. */
type Proof = Pick<ChainLink, 'sequenceNo' | 'recordHash'>;
const proofOf = (p: Proof) => ({ sequenceNo: p.sequenceNo, recordHash: p.recordHash });
const rate = (value: Amount) => toAmount(value);

const transportOf = (company: TourCompany, tour: TourPlan) => ({
  driverName: tour.driver.fullName,
  driverIdNumber: tour.driver.idNumber,
  vehiclePlate: tour.vehicle.plate,
  authorizationNo: company.blAuthorization?.number ?? null,
  authorizationDate: company.blAuthorization?.date ?? null,
});

export function salesSnapshot(
  w: Writer,
  input: {
    readonly type: 'BL' | 'FACTURE';
    readonly number: string;
    readonly dueDate: string | null;
    readonly client: LegalParty & { readonly kind: string };
    readonly lines: readonly (QuoteLine & {
      readonly lots: readonly { readonly code: string; readonly expiryDate: string | null }[];
    })[];
    readonly taxes: readonly { rate: Amount; base: Amount; tva: Amount; mention: string | null }[];
    readonly ht: Amount;
    readonly tva: Amount;
    readonly ttc: Amount;
    readonly paid: { mode: 'CASH' | 'CHECK'; reference: string | null } | null;
    readonly proof: Proof;
  },
): SalesDocumentPrintInput {
  return {
    type: 'SALES_DOCUMENT',
    documentType: input.type,
    number: input.number,
    issueDate: w.date,
    dueDate: input.dueDate,
    deliveryDate: w.date,
    seller: partyOf(w.company),
    buyer: partyOf(input.client),
    buyerIsConsumer: input.client.kind === 'INDIVIDUAL',
    lines: input.lines.map((l) => ({
      reference: l.product.sku,
      description: l.product.nameFr,
      descriptionAr: l.product.nameAr,
      packagingLabel: l.packaging.labelFr,
      packagingLabelAr: l.packaging.labelAr,
      quantity: toAmount(l.quantity),
      unitPriceHt: toAmount(l.unitPriceHt),
      discountRate: rate(l.discountRate),
      isFreeGoods: l.isFree,
      lineHt: toAmount(l.ht),
      tvaRate: rate(l.tvaRate),
      lots: l.lots.map((lot) => ({ ...lot })),
    })),
    taxes: input.taxes.map((t) => ({
      tvaRate: rate(t.rate),
      baseHt: toAmount(t.base),
      tvaAmount: toAmount(t.tva),
      exemptionReason: t.mention,
    })),
    totalHt: toAmount(input.ht),
    totalTva: toAmount(input.tva),
    totalTtc: toAmount(input.ttc),
    // The duty is on the receipt, which is its own document.
    stampDuty: '0.0000',
    netPayable: toAmount(input.ttc),
    payment: input.paid && {
      mode: input.paid.mode,
      reference: input.paid.reference,
      date: w.date,
      isCollected: true,
    },
    transport: transportOf(w.company, w.tour),
    proof: proofOf(input.proof),
  };
}

export function receiptSnapshot(
  w: Writer,
  input: {
    readonly number: string;
    readonly client: LegalParty;
    readonly mode: 'CASH' | 'CHECK';
    readonly check: { number: string; bankName: string; dueDate: string } | null;
    readonly amount: Amount;
    readonly stamp: StampDuty;
    readonly allocations: readonly { number: string; issueDate: string; amount: Amount }[];
    readonly unallocated: Amount;
    readonly balanceAfter: string;
    readonly proof: Proof;
  },
): PaymentReceiptPrintInput {
  return {
    type: 'PAYMENT_RECEIPT',
    number: input.number,
    issueDate: w.date,
    company: partyOf(w.company),
    partner: partyOf(input.client),
    mode: input.mode,
    reference: input.check?.number ?? null,
    bank: input.check?.bankName ?? null,
    dueDate: input.check?.dueDate ?? null,
    amount: toAmount(input.amount),
    stampDuty: toAmount(input.stamp.duty),
    total: toAmount(input.stamp.duty.plus(input.amount)),
    allocations: input.allocations.map((a) => ({ ...a, amount: toAmount(a.amount) })),
    unallocated: toAmount(input.unallocated),
    balanceAfter: input.balanceAfter,
    cashier: w.tour.driver.fullName,
    proof: proofOf(input.proof),
  };
}

/** Goods that change place without a sale: back from a client, or off the van at the end. */
export function slipSnapshot(
  w: Writer,
  input: {
    readonly slipType: 'LOADING' | 'UNLOADING' | 'TRANSFER';
    readonly number: string;
    readonly from: string;
    readonly to: string;
    readonly openingCash: string | null;
    readonly lines: readonly {
      readonly sku: string;
      readonly nameFr: string;
      readonly nameAr: string | null;
      readonly packagingLabel: string;
      readonly packagingLabelAr: string | null;
      readonly packagingQuantity: Amount;
      readonly baseQuantity: Amount;
      readonly baseUnit: string;
      readonly baseUnitAr: string | null;
      readonly lotNumber: string | null;
      readonly expiryDate: string | null;
    }[];
    readonly notes: string | null;
    readonly proof: Proof | null;
  },
): StockSlipPrintInput {
  return {
    type: 'STOCK_SLIP',
    slipType: input.slipType,
    number: input.number,
    issueDate: w.date,
    company: partyOf(w.company),
    from: { name: input.from },
    to: { name: input.to },
    transport: transportOf(w.company, w.tour),
    route: w.tour.route?.name ?? null,
    tourNumber: w.tour.number,
    openingCash: input.openingCash,
    lines: input.lines.map((l) => ({
      reference: l.sku,
      description: l.nameFr,
      descriptionAr: l.nameAr,
      packagingLabel: l.packagingLabel,
      packagingLabelAr: l.packagingLabelAr,
      packagingQuantity: toAmount(l.packagingQuantity),
      baseQuantity: toAmount(l.baseQuantity),
      baseUnit: l.baseUnit,
      baseUnitAr: l.baseUnitAr,
      lots: l.lotNumber === null ? [] : [{ code: l.lotNumber, expiryDate: l.expiryDate }],
    })),
    notes: input.notes,
    proof: input.proof && proofOf(input.proof),
  };
}
/** The Z slip that goes in the envelope with the money. */
export function zSnapshot(
  w: Writer,
  input: {
    readonly closing: DailyClosingRecord;
    readonly figures: {
      readonly receipts: Amount;
      readonly stamp: Amount;
      readonly expenses: Amount;
    };
    readonly proof: Proof;
  },
): ZClosingPrintInput {
  const { closing: z, figures } = input;
  const modes = z.lines.filter((l) => l.kind === 'PAYMENT_MODE' && l.key === 'CHECK');
  return {
    type: 'Z_CLOSING',
    number: `Z-${w.device.code}-${z.zNumber.padStart(4, '0')}`,
    company: partyOf(w.company),
    cashbox: `${z.account.code} · ${w.tour.vehicle.plate}`,
    cashier: w.tour.driver.fullName,
    businessDate: z.businessDate,
    coversFrom: z.coversFrom === z.businessDate ? null : z.coversFrom,
    closedAt: z.closedAt,
    cash: {
      opening: toAmount(z.openingBalance),
      receipts: toAmount(figures.receipts),
      stampDuty: toAmount(figures.stamp),
      refunds: '0.0000',
      expenses: toAmount(figures.expenses),
      transfers: '0.0000',
      expected: toAmount(z.expectedBalance),
      counted: toAmount(z.countedBalance),
      difference: toAmount(z.difference),
      differenceReason: z.differenceReason,
    },
    denominations: Object.entries(z.denominations ?? {})
      .sort(([a], [b]) => D(b).cmp(a))
      .map(([value, count]) => ({ value, count })),
    otherModes: modes.map((m) => ({ mode: 'CHECK', count: m.count, total: toAmount(m.in) })),
    sales: {
      documentCount: z.salesCount,
      byRate: z.lines
        .filter((l) => l.kind === 'TVA_RATE')
        .map((l) => ({
          tvaRate: toAmount(w.ruleset.tvaRates.find((r) => r.code === l.key)?.rate ?? '0'),
          baseHt: toAmount(l.tvaBase),
          tvaAmount: toAmount(l.tvaAmount),
        })),
      totalTtc: toAmount(z.salesTtc),
      avoirsTtc: '0.0000',
    },
    series: z.lines.flatMap((l) =>
      l.kind === 'SERIES' && l.firstNumber !== null && l.lastNumber !== null
        ? [{ first: l.firstNumber, last: l.lastNumber }]
        : [],
    ),
    runningTotal: toAmount(z.cumulativeSalesTtc),
    chainRange:
      z.firstSequenceNo !== null && z.lastSequenceNo !== null
        ? { first: z.firstSequenceNo, last: z.lastSequenceNo }
        : null,
    proof: proofOf(input.proof),
  };
}
