import { z } from 'zod';
import { documentDeposit, documentDepositInput } from './deposits.js';
import { endpoint } from './endpoint.js';
import { gated } from './gating.js';
import { lotNumber } from './lots.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  pageOf,
  pageQuery,
  positiveDecimalString,
  rateString,
  reason,
  uuid,
  version,
} from './primitives.js';

/** Suppliers, purchase orders, goods receipts, supplier invoices and supplier credit notes. */
const readSuppliers = { audience: 'tenant', permission: 'purchasing.supplier.read' } as const;
const manageSuppliers = { audience: 'tenant', permission: 'purchasing.supplier.manage' } as const;
const readPurchases = { audience: 'tenant', permission: 'purchasing.document.read' } as const;
const writePurchases = { audience: 'tenant', permission: 'purchasing.document.write' } as const;
const validatePurchases = {
  audience: 'tenant',
  permission: 'purchasing.document.validate',
} as const;

const byLot = { module: 'batch_fefo' } as const;
const withDeposits = { module: 'packaging_deposits' } as const;

const text = (max: number) => z.string().trim().max(max).nullable().optional();

// Suppliers ----------------------------------------------------------------------------

export const supplierKind = z.enum(['COMPANY', 'INDIVIDUAL', 'PUBLIC_BODY', 'FOREIGN']);
export const supplier = z.object({
  /** The partner. A firm that also buys from the customer has one identity and one id. */
  id: uuid,
  code: z.string(),
  kind: supplierKind,
  legalName: z.string(),
  legalNameAr: z.string().nullable(),
  tradeName: z.string().nullable(),
  legalForm: z.string().nullable(),
  rc: z.string().nullable(),
  nif: z.string().nullable(),
  nis: z.string().nullable(),
  ai: z.string().nullable(),
  address: z.string().nullable(),
  wilayaCode: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  notes: z.string().nullable(),
  isAlsoClient: z.boolean(),
  isArchived: z.boolean(),
  /** Terms in the current company. */
  currencyCode: z.string(),
  paymentTermDays: z.int(),
  leadTimeDays: z.int().nullable(),
  isBlocked: z.boolean(),
  /** What the company owes. Below zero: an advance or a credit. */
  balance: decimalString,
  /** Missing identity fields without which the TVA of an invoice cannot be deducted. */
  missingForTva: z.array(z.enum(['nif', 'address'])),
  version,
});
export type Supplier = z.infer<typeof supplier>;
const supplierInput = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._-]{0,29}$/)
    .optional(),
  kind: supplierKind,
  legalName: z.string().trim().min(2).max(240),
  legalNameAr: text(240),
  tradeName: text(240),
  legalForm: z
    .enum([
      'PERSONNE_PHYSIQUE',
      'EURL',
      'SARL',
      'SPA',
      'SPAS',
      'SNC',
      'SCS',
      'SCA',
      'COOPERATIVE',
      'EPE',
      'GROUPEMENT',
      'AUTRE',
    ])
    .nullable()
    .optional(),
  /** Text: leading zeros matter. */
  rc: text(30),
  nif: text(20),
  nis: text(20),
  ai: text(20),
  address: text(500),
  wilayaCode: z
    .string()
    .regex(/^\d{2}$/)
    .nullable()
    .optional(),
  phone: text(60),
  email: z.email().max(254).nullable().optional(),
  notes: text(2000),
  paymentTermDays: z.int().min(0).max(365).optional(),
  leadTimeDays: z.int().min(0).max(365).nullable().optional(),
  isBlocked: z.boolean().optional(),
});

export const suppliers = {
  list: endpoint({
    id: 'suppliers.list',
    method: 'GET',
    path: '/api/v1/suppliers',
    access: readSuppliers,
    query: pageQuery.extend({ archived: z.enum(['true', 'false']).default('false') }),
    response: pageOf(supplier),
  }),
  get: endpoint({
    id: 'suppliers.get',
    method: 'GET',
    path: '/api/v1/suppliers/:id',
    access: readSuppliers,
    params: idParams,
    response: supplier,
  }),
  create: endpoint({
    id: 'suppliers.create',
    method: 'POST',
    path: '/api/v1/suppliers',
    access: manageSuppliers,
    body: supplierInput.extend({ kind: supplierKind.default('COMPANY') }),
    response: supplier,
    status: 201,
    idempotent: true,
  }),
  /** Makes an existing client a supplier too, instead of typing the same firm twice. */
  adopt: endpoint({
    id: 'suppliers.adopt',
    method: 'POST',
    path: '/api/v1/suppliers/:id/adopt',
    access: manageSuppliers,
    params: idParams,
    response: supplier,
  }),
  update: endpoint({
    id: 'suppliers.update',
    method: 'PATCH',
    path: '/api/v1/suppliers/:id',
    access: manageSuppliers,
    params: idParams,
    body: supplierInput.partial().extend({ isArchived: z.literal(true).optional(), version }),
    response: supplier,
  }),
  /** Every line of the supplier's account, oldest first, with the running balance. */
  statement: endpoint({
    id: 'suppliers.statement',
    method: 'GET',
    path: '/api/v1/suppliers/:id/statement',
    access: readSuppliers,
    params: idParams,
    query: z.object({ from: fiscalDate, to: fiscalDate }),
    response: z.object({
      openingBalance: decimalString,
      closingBalance: decimalString,
      items: z.array(
        z.object({
          id: uuid,
          entryDate: fiscalDate,
          dueDate: fiscalDate.nullable(),
          kind: z.string(),
          reference: z.string().nullable(),
          /** Positive: the company owes more. */
          amount: decimalString,
          balance: decimalString,
          purchaseDocumentId: uuid.nullable(),
          paymentId: uuid.nullable(),
        }),
      ),
    }),
  }),
  /** Last price paid, to fill a new line. */
  products: endpoint({
    id: 'suppliers.products',
    method: 'GET',
    path: '/api/v1/suppliers/:id/products',
    access: readSuppliers,
    params: idParams,
    query: pageQuery,
    response: pageOf(
      z.object({
        /** Same as `productId`. */
        id: uuid,
        productId: uuid,
        sku: z.string(),
        nameFr: z.string(),
        nameAr: z.string().nullable(),
        packagingId: uuid.nullable(),
        supplierSku: z.string().nullable(),
        lastPriceHt: z.string().nullable(),
        lastPurchasedOn: fiscalDate.nullable(),
      }),
    ),
  }),
};

// Documents ----------------------------------------------------------------------------

export const purchaseDocumentType = z.enum([
  /** Order sent to the supplier. Moves nothing. */
  'BON_COMMANDE',
  /** Goods received, before the invoice. Moves stock at the price on the line. */
  'BON_RECEPTION',
  /** Supplier invoice. Moves stock only for lines that no receipt covers. */
  'FACTURE_FOURNISSEUR',
  /** Supplier credit note, for goods sent back or a price reduction. */
  'AVOIR_FOURNISSEUR',
]);
export type PurchaseDocumentType = z.infer<typeof purchaseDocumentType>;
export const purchasePaymentMode = z.enum([
  'CASH',
  'CHECK',
  'DRAFT',
  'BANK_TRANSFER',
  'CARD',
  'CASH_BANK_DEPOSIT',
  'ON_CREDIT',
  'MIXED',
]);

const summaryShape = {
  id: uuid,
  type: purchaseDocumentType,
  status: z.enum(['DRAFT', 'VALIDATED', 'DISCARDED']),
  /** Our own number. Null while a draft. */
  number: z.string().nullable(),
  supplierNumber: z.string().nullable(),
  supplierDate: fiscalDate.nullable(),
  /** Day we record it: today while a draft, then the day of validation. */
  issueDate: fiscalDate,
  dueDate: fiscalDate.nullable(),
  expectedOn: fiscalDate.nullable(),
  supplierId: uuid,
  supplierName: z.string(),
  supplierNameAr: z.string().nullable(),
  warehouseId: uuid.nullable(),
  currencyCode: z.string(),
  totalHt: z.string(),
  totalTva: z.string(),
  totalTtc: z.string(),
  /** What is owed: TTC plus the deposits on packaging. */
  netPayable: z.string(),
  settledAmount: z.string(),
  settlementStatus: z.enum(['UNPAID', 'PARTIAL', 'PAID']),
  /** For an order: what has been received. For a receipt: what has been invoiced. */
  fulfilmentStatus: z.enum(['NOT_APPLICABLE', 'OPEN', 'PARTIAL', 'COMPLETE', 'CLOSED']),
  cancellationStatus: z.enum(['NONE', 'PARTIALLY_CREDITED', 'CANCELLED']),
  version,
};
export const purchaseDocumentSummary = z.object(summaryShape);
export type PurchaseDocumentSummary = z.infer<typeof purchaseDocumentSummary>;

export const purchaseLine = z.object({
  id: uuid,
  lineNo: z.int(),
  /** Null for a charge, such as transport. */
  productId: uuid.nullable(),
  sku: z.string().nullable(),
  packagingId: uuid.nullable(),
  packagingNameFr: z.string().nullable(),
  packagingNameAr: z.string().nullable(),
  description: z.string(),
  /** The product's name as it is today. Null for a charge. */
  descriptionAr: z.string().nullable(),
  packagingQuantity: z.string(),
  /** In base units. */
  quantity: z.string(),
  unitPriceHt: z.string(),
  discountRate: z.string(),
  /** After the line discount and its share of the document discount. */
  lineHt: z.string(),
  tvaCode: z.string(),
  tvaRate: z.string(),
  /** The line this one receives, invoices or credits. */
  sourceLineId: uuid.nullable(),
  /** In base units: not yet received, invoiced or credited by a later document. */
  remainingQuantity: z.string(),
  /** Whether the product follows lots, so the line needs one to be received. */
  tracksLots: gated(z.boolean(), byLot),
  /** Received or sent back. A delivery of two lots has two lines. */
  lotNumber: gated(z.string().nullable(), byLot),
  productionDate: gated(fiscalDate.nullable(), byLot),
  expiryDate: gated(fiscalDate.nullable(), byLot),
});
export type PurchaseLine = z.infer<typeof purchaseLine>;

export const purchaseDocument = z.object({
  ...summaryShape,
  exchangeRate: z.string(),
  paymentMode: purchasePaymentMode.nullable(),
  discountAmount: z.string(),
  correctsId: uuid.nullable(),
  /** Goods go back to the supplier. Only for a credit note. */
  returnsGoods: z.boolean(),
  notes: z.string().nullable(),
  lines: z.array(purchaseLine),
  /** Returnable packaging of the supplier. Outside HT and TVA, inside `netPayable`. */
  packagingDeposits: gated(z.array(documentDeposit), withDeposits),
  packagingDepositTotal: gated(z.string(), withDeposits),
  /** Typed or counted, so no longer worked out from the packagings of the lines. */
  packagingDepositsTyped: gated(z.boolean(), withDeposits),
  taxes: z.array(
    z.object({
      tvaCode: z.string(),
      tvaRate: z.string(),
      baseHt: z.string(),
      tvaAmount: z.string(),
      isDeductible: z.boolean(),
      nonDeductibleReason: z.string().nullable(),
    }),
  ),
  /** Documents before and after this one in the chain. */
  links: z.array(
    z.object({
      id: uuid,
      type: purchaseDocumentType,
      number: z.string().nullable(),
      direction: z.enum(['SOURCE', 'TARGET']),
    }),
  ),
  /**
   * On a draft, as codes: `supplier_identity_incomplete` (missing), `price_changed` (lineNo,
   * lastPriceHt), `more_than_ordered` (lineNo, remaining), `cash_over_limit` (limit),
   * `lot_missing` (lineNo), `lot_expires_soon` (lineNo, expiryDate).
   */
  warnings: z.array(
    z.object({ code: z.string(), params: z.record(z.string(), z.string()).optional() }),
  ),
  validatedAt: instant.nullable(),
  validatedBy: z.string().nullable(),
});
export type PurchaseDocument = z.infer<typeof purchaseDocument>;

/** Header and lines, saved whole. */
const purchaseInput = z.object({
  supplierId: uuid,
  /** Where goods enter or leave. The default warehouse when left out. */
  warehouseId: uuid.nullable().optional(),
  supplierNumber: text(80),
  supplierDate: fiscalDate.nullable().optional(),
  /** An invoice left without one takes the supplier's payment term. */
  dueDate: fiscalDate.nullable().optional(),
  expectedOn: fiscalDate.nullable().optional(),
  paymentMode: purchasePaymentMode.nullable().optional(),
  /** Off the whole document, before TVA. Shared over the lines. */
  discountAmount: positiveDecimalString.default('0'),
  notes: text(2000),
  /** Credit note: the invoice it corrects, and whether goods leave. */
  correctsId: uuid.nullable().optional(),
  returnsGoods: z.boolean().default(false),
  lines: z
    .array(
      z.object({
        productId: uuid.nullable().optional(),
        packagingId: uuid.nullable().optional(),
        /** The product's name when left out. Required for a charge. */
        description: z.string().trim().min(1).max(500).optional(),
        quantity: positiveDecimalString,
        unitPriceHt: positiveDecimalString,
        discountRate: rateString.default('0'),
        /** The product's code when left out. Required for a charge. */
        tvaCode: z.string().max(20).optional(),
        /** Two lines may receive the same line of an order, one for each lot. */
        sourceLineId: uuid.nullable().optional(),
        /**
         * Goods that follow lots need a number and an expiry date to be received. The date may
         * come from the production date and the shelf life of the product.
         */
        lotNumber: gated(lotNumber.nullable().optional(), byLot),
        productionDate: gated(fiscalDate.nullable().optional(), byLot),
        expiryDate: gated(fiscalDate.nullable().optional(), byLot),
      }),
    )
    .min(1)
    .max(1000),
  /** Left out: what the packagings of the lines call for. Typed ones must be sent every time. */
  packagingDeposits: gated(documentDepositInput.optional(), withDeposits),
  /**
   * The TVA printed by the supplier, when it differs from ours by rounding. Accepted up to one
   * dinar per rate.
   */
  supplierTva: z
    .array(z.object({ tvaCode: z.string().max(20), tvaAmount: positiveDecimalString }))
    .max(10)
    .optional(),
});

export const purchaseDocuments = {
  list: endpoint({
    id: 'purchaseDocuments.list',
    method: 'GET',
    path: '/api/v1/purchase-documents',
    access: readPurchases,
    query: pageQuery.extend({
      type: purchaseDocumentType.optional(),
      status: z.enum(['DRAFT', 'VALIDATED', 'DISCARDED']).optional(),
      supplierId: uuid.optional(),
      from: fiscalDate.optional(),
      to: fiscalDate.optional(),
      /** Orders to receive, receipts to invoice, invoices to pay. */
      open: z.enum(['true', 'false']).optional(),
    }),
    response: pageOf(purchaseDocumentSummary),
  }),
  get: endpoint({
    id: 'purchaseDocuments.get',
    method: 'GET',
    path: '/api/v1/purchase-documents/:id',
    access: readPurchases,
    params: idParams,
    response: purchaseDocument,
  }),
  create: endpoint({
    id: 'purchaseDocuments.create',
    method: 'POST',
    path: '/api/v1/purchase-documents',
    access: writePurchases,
    body: purchaseInput.extend({ type: purchaseDocumentType }),
    response: purchaseDocument,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'purchaseDocuments.update',
    method: 'PUT',
    path: '/api/v1/purchase-documents/:id',
    access: writePurchases,
    params: idParams,
    body: purchaseInput.extend({ version }),
    response: purchaseDocument,
  }),
  discard: endpoint({
    id: 'purchaseDocuments.discard',
    method: 'POST',
    path: '/api/v1/purchase-documents/:id/discard',
    access: writePurchases,
    params: idParams,
    body: z.object({ version, reason: reason.optional() }),
    response: purchaseDocument,
  }),
  /** A draft of the next document with what is left: order, receipt, invoice, credit note. */
  convert: endpoint({
    id: 'purchaseDocuments.convert',
    method: 'POST',
    path: '/api/v1/purchase-documents/convert',
    access: writePurchases,
    body: z.object({
      /** Several receipts of one supplier may become one invoice. */
      sourceIds: z.array(uuid).min(1).max(50),
      to: z.enum(['BON_RECEPTION', 'FACTURE_FOURNISSEUR', 'AVOIR_FOURNISSEUR']),
    }),
    response: purchaseDocument,
    status: 201,
    idempotent: true,
  }),
  /** Takes our number, moves stock and cost, records the debt and the TVA, and freezes it. */
  validate: endpoint({
    id: 'purchaseDocuments.validate',
    method: 'POST',
    path: '/api/v1/purchase-documents/:id/validate',
    access: validatePurchases,
    params: idParams,
    body: z.object({ version }),
    response: purchaseDocument,
    idempotent: true,
  }),
};
