import { z } from 'zod';
import {
  customFields,
  decimalString,
  documentRef,
  fiscalDate,
  instant,
  NO_TRANSPORT,
  optionalAmount,
  optionalDate,
  paymentMode,
  positiveDecimalString,
  printLot,
  printParty,
  printProof,
  printTransport,
  rateString,
  text,
} from './common.js';

/** Money received or paid out. A receipt in cash is what bears the stamp duty. */
export const paymentReceiptPrint = z.object({
  type: z.literal('PAYMENT_RECEIPT'),
  /** `PAID`: the voucher of a supplier payment or an expense. */
  direction: z.enum(['RECEIVED', 'REFUNDED', 'PAID']).default('RECEIVED'),
  number: z.string().min(1),
  issueDate: fiscalDate,
  company: printParty,
  /** `null` for an expense without a known beneficiary, which then needs a `label`. */
  partner: printParty.nullable(),
  /** What it was for. */
  label: text,
  mode: paymentMode,
  reference: text,
  bank: text,
  dueDate: optionalDate,
  /** Applied to the debt, without stamp duty. */
  amount: positiveDecimalString,
  stampDuty: positiveDecimalString.default('0'),
  /** Stamp duty given back to the client with a cash refund. */
  stampCredit: positiveDecimalString.default('0'),
  /** `amount` + `stampDuty` + `stampCredit`: what changed hands. */
  total: positiveDecimalString,
  allocations: z.array(documentRef.extend({ amount: positiveDecimalString })).default([]),
  /** Part of `amount` not allocated to a document. Not compared when there is no partner. */
  unallocated: positiveDecimalString.default('0'),
  balanceAfter: optionalAmount,
  cashier: text,
  notes: text,
  proof: printProof,
});
export type PaymentReceiptPrint = z.infer<typeof paymentReceiptPrint>;
export type PaymentReceiptPrintInput = z.input<typeof paymentReceiptPrint>;

/** Documents we issue to a supplier. A supplier's own invoice is never reprinted. */
export const purchaseDocumentPrint = z.object({
  type: z.literal('PURCHASE_DOCUMENT'),
  documentType: z.enum(['BON_COMMANDE', 'BON_RECEPTION']),
  number: z.string().min(1).nullable(),
  issueDate: fiscalDate,
  expectedDate: optionalDate,
  company: printParty,
  supplier: printParty,
  deliveryAddress: text,
  /** The order a receipt answers, or the supplier's own slip. */
  sources: z.array(documentRef).default([]),
  lines: z
    .array(
      z.object({
        reference: text,
        /** The supplier's own code for the item. */
        supplierReference: text,
        description: z.string().min(1),
        descriptionAr: text,
        packagingLabel: text,
        packagingLabelAr: text,
        quantity: positiveDecimalString,
        /** `null` on a receipt printed without prices. */
        unitPriceHt: positiveDecimalString.nullable().default(null),
        discountRate: rateString.default('0'),
        lineHt: positiveDecimalString.nullable().default(null),
        tvaRate: rateString.nullable().default(null),
        lots: z.array(printLot).default([]),
      }),
    )
    .min(1),
  /** `null` on a receipt printed without prices. */
  totals: z
    .object({
      totalHt: positiveDecimalString,
      totalTva: positiveDecimalString,
      totalTtc: positiveDecimalString,
    })
    .nullable()
    .default(null),
  notes: text,
  proof: printProof,
});
export type PurchaseDocumentPrint = z.infer<typeof purchaseDocumentPrint>;
export type PurchaseDocumentPrintInput = z.input<typeof purchaseDocumentPrint>;

const stockPlace = z.object({ name: z.string().min(1), nameAr: text, address: text });

/** Goods that travel without being sold: van loading, van return, transfer between depots. */
export const stockSlipPrint = z.object({
  type: z.literal('STOCK_SLIP'),
  slipType: z.enum(['LOADING', 'UNLOADING', 'TRANSFER']),
  number: z.string().min(1).nullable(),
  issueDate: fiscalDate,
  company: printParty,
  from: stockPlace,
  to: stockPlace,
  transport: printTransport.default(NO_TRANSPORT),
  /** Tour or sector. */
  route: text,
  tourNumber: text,
  openingCash: optionalAmount,
  lines: z
    .array(
      z.object({
        reference: text,
        description: z.string().min(1),
        descriptionAr: text,
        packagingLabel: text,
        packagingLabelAr: text,
        packagingQuantity: positiveDecimalString,
        /** In base units, with their name. */
        baseQuantity: positiveDecimalString,
        baseUnit: z.string(),
        baseUnitAr: text,
        lots: z.array(printLot).default([]),
      }),
    )
    .min(1),
  notes: text,
  customFields,
  proof: printProof,
});
export type StockSlipPrint = z.infer<typeof stockSlipPrint>;
export type StockSlipPrintInput = z.input<typeof stockSlipPrint>;

/**
 * Relevé client. Running balances are computed and compared with `closingBalance`. What the
 * client is asked for also counts the deliveries still to invoice.
 */
export const customerStatementPrint = z.object({
  type: z.literal('CUSTOMER_STATEMENT'),
  company: printParty,
  customer: printParty,
  from: fiscalDate,
  to: fiscalDate,
  /** Positive: the client owes us. */
  openingBalance: decimalString,
  entries: z.array(
    z.object({
      date: fiscalDate,
      dueDate: optionalDate,
      kind: z.enum([
        'OPENING',
        'FACTURE',
        'BL_UNINVOICED',
        'AVOIR',
        'PAYMENT',
        'REFUND',
        'BOUNCED_CHECK',
        'WRITE_OFF',
        'ADJUSTMENT',
        'REVERSAL',
      ]),
      reference: text,
      label: text,
      /** Signed as in `partner_ledger_entries`: positive when the debt grows. */
      amount: decimalString,
    }),
  ),
  closingBalance: decimalString,
  /** Delivered by the `to` date and not invoiced by then. On no entry. */
  uninvoicedDeliveries: optionalAmount,
  /** Unpaid amounts by days overdue, on the `to` date. */
  aging: z
    .object({
      notDue: decimalString,
      days0To30: decimalString,
      days31To60: decimalString,
      days61To90: decimalString,
      over90: decimalString,
    })
    .nullable()
    .default(null),
  creditLimit: optionalAmount,
  /** Cheques and drafts received but not yet cashed. */
  pendingInstruments: optionalAmount,
});
export type CustomerStatementPrint = z.infer<typeof customerStatementPrint>;
export type CustomerStatementPrintInput = z.input<typeof customerStatementPrint>;

/** Daily cash closing, fiscal-dz.md section 8. */
export const zClosingPrint = z.object({
  type: z.literal('Z_CLOSING'),
  number: z.string().min(1),
  company: printParty,
  cashbox: z.string().min(1),
  cashier: text,
  businessDate: fiscalDate,
  /** Set when earlier days had no closing of their own. */
  coversFrom: optionalDate,
  closedAt: instant,
  cash: z.object({
    opening: decimalString,
    receipts: decimalString,
    stampDuty: decimalString,
    /** With the stamp duty given back. */
    refunds: decimalString,
    expenses: decimalString,
    /** Positive, although it leaves the cashbox. */
    supplierPayments: positiveDecimalString.default('0'),
    /** Signed: positive when cash came in. */
    transfers: decimalString,
    /** Signed as well: reversals, salaries, taxes, the first balance of a new cashbox. */
    other: decimalString.default('0'),
    expected: decimalString,
    counted: decimalString,
    difference: decimalString,
    differenceReason: text,
  }),
  denominations: z
    .array(z.object({ value: positiveDecimalString, count: z.int().nonnegative() }))
    .default([]),
  otherModes: z
    .array(z.object({ mode: paymentMode, count: z.int().nonnegative(), total: decimalString }))
    .default([]),
  sales: z.object({
    documentCount: z.int().nonnegative(),
    byRate: z.array(
      z.object({ tvaRate: rateString, baseHt: decimalString, tvaAmount: decimalString }),
    ),
    totalTtc: decimalString,
    avoirsTtc: decimalString,
  }),
  series: z.array(z.object({ first: z.string(), last: z.string() })).default([]),
  /** Total TTC since the cashbox was created, never reset. */
  runningTotal: decimalString,
  chainRange: z.object({ first: z.string(), last: z.string() }).nullable().default(null),
  proof: printProof,
});
export type ZClosingPrint = z.infer<typeof zClosingPrint>;
export type ZClosingPrintInput = z.input<typeof zClosingPrint>;
