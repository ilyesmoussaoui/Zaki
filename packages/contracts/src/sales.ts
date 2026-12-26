import { z } from 'zod';
import { exposure } from './clients.js';
import { documentDeposit, documentDepositInput } from './deposits.js';
import { customFieldsInput, customFieldsOutput } from './custom-fields.js';
import { endpoint } from './endpoint.js';
import { gated } from './gating.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  noContent,
  pageOf,
  pageQuery,
  positiveDecimalString,
  rateString,
  uuid,
  version,
} from './primitives.js';
import { receiptPart } from './treasury.js';

/**
 * The document chain Devis, BC, BL, Facture, Avoir. docs/spec/contracts.md, section 6.
 *
 * A draft is saved whole, header and lines in one call, and the answer carries every figure the
 * server computed. A validated document never changes: only an avoir corrects it.
 */

export const salesDocumentType = z.enum(['DEVIS', 'BC', 'BL', 'FACTURE', 'AVOIR']);
export type SalesDocumentType = z.infer<typeof salesDocumentType>;
export const documentStatus = z.enum(['DRAFT', 'VALIDATED', 'DISCARDED']);
export const invoiceKind = z.enum(['STANDARD', 'RECAPITULATIVE']);
export const avoirKind = z.enum(['FULL', 'PARTIAL']);
export const avoirReason = z.enum([
  'RETURN',
  'PRICE_CORRECTION',
  'QUANTITY_CORRECTION',
  'DISCOUNT',
  'CANCELLATION',
  'OTHER',
]);
export const salesChannel = z.enum(['OFFICE', 'COUNTER', 'VAN', 'PORTAL', 'RECOVERED']);
export const settlementStatus = z.enum(['UNPAID', 'PARTIAL', 'PAID']);
export const cancellationStatus = z.enum(['NONE', 'PARTIALLY_CREDITED', 'CANCELLED']);
export const fulfilmentStatus = z.enum(['NOT_APPLICABLE', 'OPEN', 'PARTIAL', 'COMPLETE', 'CLOSED']);
/** How the client intends to pay. `ON_CREDIT`: later, by a means not known yet. */
export const paymentTerms = z.enum([
  'CASH',
  'CHECK',
  'DRAFT',
  'BANK_TRANSFER',
  'CARD',
  'CASH_BANK_DEPOSIT',
  'ON_CREDIT',
  'MIXED',
]);

const withDeposits = { module: 'packaging_deposits' } as const;
const strictlyPositive = positiveDecimalString.refine((v) => /[1-9]/.test(v), 'positive');
const percentage = rateString.refine((v) => /^(\d{1,2}(\.\d+)?|100(\.0+)?)$/.test(v), 'percentage');

const lotInput = z.object({ lotId: uuid, quantity: strictlyPositive });

/** What a user types on one line. Everything else is resolved by the server. */
export const lineInput = z.object({
  /** Null for a free-text line, such as transport. It needs `description` and `unitPriceHt`. */
  productId: uuid.nullable(),
  /** The unit sold. Defaults to the product's sales unit. */
  packagingId: uuid.optional(),
  /** Defaults to the product's name. */
  description: z.string().trim().min(1).max(1000).optional(),
  /** As typed, in the chosen unit: `10` cartons. */
  quantity: strictlyPositive,
  /**
   * For one unit of the packaging. Leave it out to take the client's price. A different price
   * than the resolved one needs `sales.price.override`, or a supervisor at validation.
   */
  unitPriceHt: positiveDecimalString.optional(),
  discountRate: percentage.optional(),
  /** Bonus goods: normal price, 100 % discount. */
  isFreeGoods: gated(z.boolean().optional(), { flag: 'enable_promo_free_units' }),
  /**
   * Set on a bonus line that a promotion gave. Those lines are worked out again on every save,
   * so sending them back or leaving them out gives the same draft.
   */
  promotionId: gated(uuid.nullable().optional(), { flag: 'enable_promo_free_units' }),
  /** Defaults to the product's code. `FRANCHISE` needs a valid certificate of the client. */
  tvaCode: z.string().max(20).optional(),
  /** Defaults to the document's depot. */
  warehouseId: gated(uuid.optional(), { module: 'multi_warehouse' }),
  /** In base units. Left out, lots are chosen first expired, first out. */
  lots: gated(z.array(lotInput).max(50).optional(), { module: 'batch_fefo' }),
  /** Kept from a conversion: the line this one delivers, invoices or credits. */
  sourceLineId: uuid.optional(),
});
export type SalesLineInput = z.input<typeof lineInput>;

const headerInput = z.object({
  clientId: uuid,
  /** Defaults to today. Never earlier than the last document of the series. */
  issueDate: fiscalDate.optional(),
  /** Defaults to the client's terms. */
  dueDate: fiscalDate.nullable().optional(),
  /** Devis only. */
  validUntil: fiscalDate.nullable().optional(),
  warehouseId: gated(uuid.optional(), { module: 'multi_warehouse' }),
  paymentTerms: paymentTerms.optional(),
  /** `globalDiscountRate` and `globalDiscountAmount` exclude each other. */
  globalDiscountRate: percentage.optional(),
  globalDiscountAmount: positiveDecimalString.optional(),
  /** Who earns the commission. Left out: the one of the client. */
  salesRepId: uuid.nullable().optional(),
  customFields: customFieldsInput,
  customerOrderRef: z.string().trim().max(80).nullable().optional(),
  deliveryAddress: z.string().trim().max(1000).nullable().optional(),
  vehiclePlate: z.string().trim().max(30).nullable().optional(),
  driverName: z.string().trim().max(160).nullable().optional(),
  /** Printed on a BL that replaces an invoice (decree 05-468, art. 15). */
  driverIdNumber: z.string().trim().max(40).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  /**
   * Left out: the packaging counted on the earlier documents when they are taken over whole, else
   * what the packagings of the lines call for. `packagingDepositsTyped` tells which it was.
   */
  packagingDeposits: gated(documentDepositInput.optional(), withDeposits),
  internalNotes: z.string().trim().max(4000).nullable().optional(),
  lines: z.array(lineInput).max(500),
});

export const lineWarning = z.enum([
  'MARGIN_BELOW_MINIMUM',
  'BELOW_COST',
  'STOCK_SHORT',
  'LOT_EXPIRED',
  'PRICE_OVERRIDDEN',
]);

export const salesLine = z.object({
  id: uuid,
  lineNo: z.int(),
  productId: uuid.nullable(),
  sku: z.string().nullable(),
  packagingId: uuid.nullable(),
  packagingLabel: z.string().nullable(),
  packagingLabelAr: z.string().nullable(),
  description: z.string(),
  descriptionAr: z.string().nullable(),
  quantity: decimalString,
  /** Base units in one unit sold: 24 for a carton of 24. */
  unitFactor: z.string(),
  baseQuantity: decimalString,
  unitPriceHt: decimalString,
  discountRate: rateString,
  discountAmount: decimalString,
  globalDiscountShare: decimalString,
  isFreeGoods: z.boolean(),
  promotionId: uuid.nullable(),
  tvaCode: z.string(),
  tvaRate: rateString,
  /** Final net HT, after both discounts. */
  lineHt: decimalString,
  sourceLineId: uuid.nullable(),
  /** The document of that line: on a monthly invoice, which BL delivered these goods. */
  source: z
    .object({ type: salesDocumentType, number: z.string().nullable(), issueDate: fiscalDate })
    .nullable(),
  /** Validated: base units not yet delivered, invoiced or credited by a later document. */
  remainingQuantity: decimalString,
  warehouseId: gated(uuid.nullable(), { module: 'multi_warehouse' }),
  lots: gated(
    z.array(
      z.object({
        lotId: uuid,
        lotNumber: z.string(),
        expiryDate: fiscalDate.nullable(),
        quantity: decimalString,
      }),
    ),
    { module: 'batch_fefo' },
  ),
  warnings: z.array(lineWarning),
  /** Both absent without `inventory.cost.read`. Null while a van movement awaits its cost. */
  unitCost: decimalString.nullable().optional(),
  marginRate: z.string().nullable().optional(),
});
export type SalesLine = z.infer<typeof salesLine>;

export const taxLine = z.object({
  tvaCode: z.string(),
  tvaRate: rateString,
  baseHt: decimalString,
  tvaAmount: decimalString,
  exemptionReason: z.string().nullable(),
});

export const documentTotals = z.object({
  grossHt: decimalString,
  lineDiscount: decimalString,
  globalDiscount: decimalString,
  ht: decimalString,
  tva: decimalString,
  ttc: decimalString,
  /** Only when cash was taken at validation. */
  stampDuty: decimalString,
  /** TTC, stamp duty and packaging deposits. */
  netPayable: decimalString,
});

/** One box of the coloured strip above a document. */
export const chainStep = z.object({
  id: uuid,
  type: salesDocumentType,
  status: documentStatus,
  number: z.string().nullable(),
  draftRef: z.string().nullable(),
  issueDate: fiscalDate,
  totalTtc: decimalString,
  isCurrent: z.boolean(),
});

/** What validating this document would do to the client's credit. */
export const creditEffect = z.object({
  before: exposure,
  /** Exposure after validation, when nothing is paid at once. */
  exposureAfter: decimalString,
  isExceeded: z.boolean(),
  /** `BLOCK`: validation needs `sales.credit_limit.override` or a supervisor. */
  policy: z.enum(['WARN', 'BLOCK', 'UNLIMITED']),
  clientIsBlocked: z.boolean(),
  hasOverdue: z.boolean(),
});

/** What still prevents validation, in the order the server checks it. */
export const validationBlocker = z.enum([
  'NO_LINES',
  'CLIENT_BLOCKED',
  'CLIENT_IDENTITY_INCOMPLETE',
  'CLIENT_UNVERIFIED',
  'RULESET_MISSING',
  'BL_AUTHORIZATION_MISSING',
]);

export const salesDocumentSummary = z.object({
  id: uuid,
  type: salesDocumentType,
  status: documentStatus,
  number: z.string().nullable(),
  /** `BR-7F3A21`, shown while there is no number. */
  draftRef: z.string().nullable(),
  invoiceKind: invoiceKind.nullable(),
  avoirKind: avoirKind.nullable(),
  issueDate: fiscalDate,
  dueDate: fiscalDate.nullable(),
  clientId: uuid,
  clientCode: z.string(),
  clientName: z.string(),
  clientNameAr: z.string().nullable(),
  channel: salesChannel,
  totalHt: decimalString,
  totalTtc: decimalString,
  /** TTC plus packaging deposits: what goes on the client's account. */
  owedAmount: decimalString,
  /** Of `owedAmount`, by payments and by avoirs. The rest is still to be paid. */
  settledAmount: decimalString,
  creditedAmount: decimalString,
  settlementStatus,
  cancellationStatus,
  fulfilmentStatus,
  version,
});
export type SalesDocumentSummary = z.infer<typeof salesDocumentSummary>;

export const salesDocument = salesDocumentSummary.extend({
  validUntil: fiscalDate.nullable(),
  deliveryDate: fiscalDate.nullable(),
  periodStart: fiscalDate.nullable(),
  periodEnd: fiscalDate.nullable(),
  avoirReason: avoirReason.nullable(),
  /** The invoice that this avoir credits. */
  correctsId: uuid.nullable(),
  warehouseId: gated(uuid.nullable(), { module: 'multi_warehouse' }),
  paymentTerms: paymentTerms.nullable(),
  globalDiscountRate: rateString,
  salesRepId: uuid.nullable(),
  customFields: customFieldsOutput,
  customerOrderRef: z.string().nullable(),
  deliveryAddress: z.string().nullable(),
  vehiclePlate: z.string().nullable(),
  driverName: z.string().nullable(),
  driverIdNumber: z.string().nullable(),
  notes: z.string().nullable(),
  internalNotes: z.string().nullable(),
  lines: z.array(salesLine),
  taxes: z.array(taxLine),
  totals: documentTotals,
  /**
   * Received before this invoice, with its BL. A draft shows what validation will use, a
   * validated invoice what it used. It is not to be collected again, nor is its stamp duty.
   */
  prepayments: z.array(
    z.object({
      /** Of the receipt, or of the avoir that cancelled an earlier invoice of the same BL. */
      number: z.string(),
      date: fiscalDate,
      amount: decimalString,
      /** Of the whole receipt. */
      stampDuty: decimalString,
    }),
  ),
  /** Returnable packaging. Outside HT and TVA, inside `netPayable`. */
  packagingDeposits: gated(z.array(documentDeposit), withDeposits),
  /** Counted by hand. Send the rows back at each save, or they are worked out again. */
  packagingDepositsTyped: gated(z.boolean(), withDeposits),
  packagingDepositTotal: gated(decimalString, withDeposits),
  amountInWords: z.object({ fr: z.string(), ar: z.string() }).nullable(),
  chain: z.array(chainStep),
  /** Null once validated. */
  credit: creditEffect.nullable(),
  blockers: z.array(validationBlocker),
  /** Absent without `inventory.cost.read`. */
  costTotal: decimalString.nullable().optional(),
  marginTotal: decimalString.nullable().optional(),
  integrity: z.object({ sequenceNo: z.string(), recordHash: z.string() }).nullable(),
  createdBy: z.string().nullable(),
  validatedBy: z.string().nullable(),
  validatedAt: instant.nullable(),
});
export type SalesDocument = z.infer<typeof salesDocument>;

/** One receipt for each way the client paid at validation. */
export const receipt = z.object({
  paymentId: uuid,
  number: z.string(),
  mode: paymentTerms,
  /** Taken off the debt. */
  amount: decimalString,
  stampDuty: decimalString,
  /** `amount + stampDuty`: what the cashier must receive. */
  cashDue: decimalString,
  change: decimalString,
});

const read = { audience: 'tenant', permission: 'sales.document.read' } as const;
const draft = { audience: 'tenant', permission: 'sales.document.draft' } as const;
const credit = {
  audience: 'tenant',
  permission: 'sales.credit_note.create',
  allowedUntil: 'READ_ONLY',
} as const;

export const salesDocuments = {
  list: endpoint({
    id: 'salesDocuments.list',
    method: 'GET',
    path: '/api/v1/sales-documents',
    access: read,
    /** `q` matches the number, the draft reference, the client and the client's order number. */
    query: pageQuery.extend({
      type: salesDocumentType.optional(),
      status: documentStatus.optional(),
      clientId: uuid.optional(),
      from: fiscalDate.optional(),
      to: fiscalDate.optional(),
      settlement: settlementStatus.optional(),
      fulfilment: fulfilmentStatus.optional(),
      /** Invoices past their due date and not fully settled. */
      overdue: z.enum(['true']).optional(),
    }),
    response: pageOf(salesDocumentSummary),
  }),
  get: endpoint({
    id: 'salesDocuments.get',
    method: 'GET',
    path: '/api/v1/sales-documents/:id',
    access: read,
    params: idParams,
    response: salesDocument,
  }),
  /** Starts a draft. Avoirs start with `creditNote`, recap invoices with `recap`. */
  create: endpoint({
    id: 'salesDocuments.create',
    method: 'POST',
    path: '/api/v1/sales-documents',
    access: draft,
    body: headerInput.extend({ type: z.enum(['DEVIS', 'BC', 'BL', 'FACTURE']) }),
    response: salesDocument,
    status: 201,
    idempotent: true,
  }),
  /** Replaces the whole draft. Cheap enough to call while someone types. */
  save: endpoint({
    id: 'salesDocuments.save',
    method: 'PUT',
    path: '/api/v1/sales-documents/:id',
    access: draft,
    params: idParams,
    body: headerInput.extend({ version }),
    response: salesDocument,
  }),
  /** A draft never had a number, so nothing is lost. */
  discard: endpoint({
    id: 'salesDocuments.discard',
    method: 'POST',
    path: '/api/v1/sales-documents/:id/discard',
    access: draft,
    params: idParams,
    body: z.object({ version, reason: z.string().trim().max(500).optional() }),
    response: noContent,
    status: 204,
  }),
  /**
   * F9. Takes the number, moves the stock, records debt, taxes and proof, all or nothing.
   * A refusal with `approvable` can be retried with a supervisor's PIN: subject type
   * `sales_document`, subject the document's id, and the refusal's `params` as facts. When
   * several rules refuse one after the other, send the approvals together, comma-separated.
   */
  validate: endpoint({
    id: 'salesDocuments.validate',
    method: 'POST',
    path: '/api/v1/sales-documents/:id/validate',
    access: { audience: 'tenant', permission: 'sales.document.validate' },
    params: idParams,
    body: z.object({
      version,
      /** What the screen showed. A different server total is refused, never replaced silently. */
      expectedTotalTtc: decimalString,
      /**
       * Money taken with F9, for a Facture or a BL. Cash bears stamp duty on top. Also needs
       * `treasury.receipt.create`.
       */
      payment: z.strictObject({ parts: z.array(receiptPart).min(1).max(10) }).optional(),
    }),
    response: z.object({ document: salesDocument, receipts: z.array(receipt) }),
    idempotent: true,
  }),
  /**
   * Makes the next draft from a validated document: Devis to BC, BL or Facture, BC to BL or
   * Facture, BL to Facture. Without `lines`, everything that remains.
   */
  convert: endpoint({
    id: 'salesDocuments.convert',
    method: 'POST',
    path: '/api/v1/sales-documents/:id/convert',
    access: draft,
    params: idParams,
    body: z.object({
      to: z.enum(['BC', 'BL', 'FACTURE']),
      /** Quantities in the source line's own unit. */
      lines: z
        .array(z.object({ lineId: uuid, quantity: strictlyPositive }))
        .min(1)
        .max(500)
        .optional(),
    }),
    response: salesDocument,
    status: 201,
    idempotent: true,
  }),
  /** Closes a BC whose remainder will not be delivered, and frees its reserved stock. */
  close: endpoint({
    id: 'salesDocuments.close',
    method: 'POST',
    path: '/api/v1/sales-documents/:id/close',
    access: draft,
    params: idParams,
    body: z.object({ reason: z.string().trim().min(5).max(500) }),
    response: salesDocument,
  }),
  /** BLs of one client and one month that wait for a Facture Récapitulative. */
  recapCandidates: endpoint({
    id: 'salesDocuments.recapCandidates',
    method: 'GET',
    path: '/api/v1/sales-documents/recap/candidates',
    access: read,
    query: z.strictObject({
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      clientId: uuid.optional(),
    }),
    response: z.object({
      items: z.array(
        z.object({
          clientId: uuid,
          clientName: z.string(),
          clientNameAr: z.string().nullable(),
          /** False while the client is not marked as a repeat client. */
          isRegular: z.boolean(),
          totalTtc: decimalString,
          deliveries: z.array(
            z.object({
              id: uuid,
              number: z.string(),
              issueDate: fiscalDate,
              totalTtc: decimalString,
            }),
          ),
        }),
      ),
    }),
  }),
  /**
   * One client, one calendar month, once the month has ended, with the authorisation on file
   * (decree 05-468, arts. 14 to 17). Without `deliveryIds`, every BL of the month.
   */
  recap: endpoint({
    id: 'salesDocuments.recap',
    method: 'POST',
    path: '/api/v1/sales-documents/recap',
    access: draft,
    body: z.object({
      clientId: uuid,
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      deliveryIds: z.array(uuid).min(1).max(500).optional(),
    }),
    response: salesDocument,
    status: 201,
    idempotent: true,
  }),
  /** Drafts an avoir on a validated Facture. Validate it like any other document. */
  creditNote: endpoint({
    id: 'salesDocuments.creditNote',
    method: 'POST',
    path: '/api/v1/sales-documents/:id/credit-note',
    access: credit,
    params: idParams,
    body: z.object({
      reason: avoirReason,
      note: z.string().trim().max(1000).optional(),
      /** False when the goods stay with the client: a price correction moves no stock. */
      returnsGoods: z.boolean(),
      /**
       * `quantity`, in the invoice line's own unit. `PRICE_CORRECTION` and `DISCOUNT` take
       * `amountHt` instead: what comes off the line. Without `lines`, all that remains.
       */
      lines: z
        .array(
          z.union([
            z.strictObject({ lineId: uuid, quantity: strictlyPositive }),
            z.strictObject({ lineId: uuid, amountHt: strictlyPositive }),
          ]),
        )
        .min(1)
        .max(500)
        .optional(),
      /** Crates that come back. Left out: those of the goods, as far as the client holds them. */
      packagingDeposits: gated(documentDepositInput.optional(), withDeposits),
    }),
    response: salesDocument,
    status: 201,
    idempotent: true,
  }),
};
