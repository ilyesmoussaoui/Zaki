import { z } from 'zod';
import {
  customFields,
  decimalString,
  documentRef,
  fiscalDate,
  NO_TRANSPORT,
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

export const salesDocumentType = z.enum(['DEVIS', 'BC', 'BL', 'FACTURE', 'AVOIR']);
export type SalesDocumentType = z.infer<typeof salesDocumentType>;

export const salesLinePrint = z.object({
  /** Product code. `null` for a free-text line. */
  reference: text,
  description: z.string().min(1),
  descriptionAr: text,
  /** As sold: `Carton × 24`. */
  packagingLabel: text,
  packagingLabelAr: text,
  /** Number of packages, `packaging_quantity`. */
  quantity: positiveDecimalString,
  /** Price of one package. */
  unitPriceHt: positiveDecimalString,
  discountRate: rateString.default('0'),
  /** 10+1: keeps its normal price and a 100 % discount. */
  isFreeGoods: z.boolean().default(false),
  /** `global_discount_share`. The page shows the line before it, and the discount under the lines. */
  globalDiscountShare: positiveDecimalString.default('0'),
  /** `line_ht`: final net, after the share of the document discount. */
  lineHt: positiveDecimalString,
  tvaRate: rateString,
  lots: z.array(printLot).default([]),
  customFields,
});

export const salesTaxPrint = z.object({
  tvaRate: rateString,
  baseHt: positiveDecimalString,
  tvaAmount: positiveDecimalString,
  exemptionReason: text,
});

/** Returnable packaging, invoiced outside the HT total (decree 05-468 art. 9). */
export const depositPrint = z.object({
  label: z.string().min(1),
  labelAr: text,
  quantity: decimalString,
  unitDeposit: positiveDecimalString,
  amount: decimalString,
});

/** `sales_documents` and its lines, taxes, parties and links, frozen at validation. */
export const salesDocumentPrint = z.object({
  type: z.literal('SALES_DOCUMENT'),
  documentType: salesDocumentType,
  /** `null` on a draft, which then prints as BROUILLON with no legal value. */
  number: z.string().min(1).nullable(),
  issueDate: fiscalDate,
  dueDate: optionalDate,
  /** Devis only. */
  validUntil: optionalDate,
  deliveryDate: optionalDate,
  /** Facture récapitulative only: the month it covers. */
  period: z.object({ start: fiscalDate, end: fiscalDate }).nullable().default(null),
  seller: printParty,
  buyer: printParty,
  /** A consumer shows a name and an address; a business also shows RC, NIF and NIS. */
  buyerIsConsumer: z.boolean().default(false),
  lines: z.array(salesLinePrint).min(1),
  taxes: z.array(salesTaxPrint),
  globalDiscountAmount: positiveDecimalString.default('0'),
  totalHt: positiveDecimalString,
  totalTva: positiveDecimalString,
  totalTtc: positiveDecimalString,
  /**
   * Only when cash is collected at validation, or credited on a cash avoir. A credit invoice
   * has `0` here and prints a sentence instead (fiscal-dz.md 6.1).
   */
  stampDuty: positiveDecimalString.default('0'),
  deposits: z.array(depositPrint).default([]),
  /** Total TTC + stamp duty + deposits. */
  netPayable: decimalString,
  /** Stored at validation. Computed from the total TTC when missing. */
  amountInWordsFr: text,
  amountInWordsAr: text,
  payment: z
    .object({
      mode: paymentMode,
      /** Cheque number, transfer reference or card authorisation. */
      reference: text,
      /** Decree 05-468 art. 3. The due date when nothing was collected yet. */
      date: optionalDate,
      /** True when the money came in at validation. A planned cash payment stays false. */
      isCollected: z.boolean().default(false),
    })
    .nullable()
    .default(null),
  /** Received earlier with the BLs. Inside `netPayable`, and no longer to be paid. */
  prepayments: z
    .array(
      documentRef.extend({
        amount: positiveDecimalString,
        /** Borne by the receipt, on the day of the cash. */
        stampDuty: positiveDecimalString.default('0'),
      }),
    )
    .default([]),
  /** BLs invoiced here, or the BC this BL delivers. Printed with number and date. */
  sources: z.array(documentRef.extend({ documentType: salesDocumentType })).default([]),
  /** Avoir only: the invoice it corrects. */
  corrects: documentRef.nullable().default(null),
  avoirReason: z
    .enum([
      'RETURN',
      'PRICE_CORRECTION',
      'QUANTITY_CORRECTION',
      'DISCOUNT',
      'CANCELLATION',
      'OTHER',
    ])
    .nullable()
    .default(null),
  /** Set when a full avoir cancelled this document. Adds the diagonal mark. */
  cancelledBy: documentRef.nullable().default(null),
  transport: printTransport.default(NO_TRANSPORT),
  deliveryAddress: text,
  customerOrderRef: text,
  notes: text,
  customFields,
  proof: printProof,
});
export type SalesDocumentPrint = z.infer<typeof salesDocumentPrint>;
/** What a module writes: fields with a default may be left out. */
export type SalesDocumentPrintInput = z.input<typeof salesDocumentPrint>;
