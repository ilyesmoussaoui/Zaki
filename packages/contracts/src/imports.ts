import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { gated } from './gating.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  pageOf,
  pageQuery,
  positiveDecimalString,
  reason,
  uuid,
  version,
} from './primitives.js';

/**
 * Import files: foreign invoices, customs and carriage charges, and the landed cost they give
 * each product. Every write answers with the whole file, computed again, and takes the version of
 * the file.
 */
const gate = { module: 'import_d10' } as const;
const read = { audience: 'tenant', permission: 'imports.file.read', gate } as const;
const manage = { audience: 'tenant', permission: 'imports.file.manage', gate } as const;
const validate = { audience: 'tenant', permission: 'imports.file.validate', gate } as const;

const lots = { module: 'batch_fefo' } as const;

const text = (max: number) => z.string().trim().max(max).nullable().optional();
const day = fiscalDate.nullable().optional();
/** Dinars for one unit of the currency. */
const rate = z.string().regex(/^(?=.*[1-9])\d{1,10}(\.\d{1,8})?$/, 'rate');
const currency = z.string().regex(/^[A-Z]{3}$/);

/** `OPEN`, `IN_TRANSIT` and `CUSTOMS` follow the dates of shipping and arrival. */
export const importStatus = z.enum([
  'OPEN',
  'IN_TRANSIT',
  'CUSTOMS',
  /** In stock, at the cost known that day. */
  'RECEIVED',
  /** Late charges were carried to stock. */
  'COSTED',
  'CLOSED',
  'CANCELLED',
]);
export type ImportStatus = z.infer<typeof importStatus>;
export const incoterm = z.enum([
  'EXW',
  'FCA',
  'FAS',
  'FOB',
  'CFR',
  'CIF',
  'CPT',
  'CIP',
  'DAP',
  'DPU',
  'DDP',
]);
export const importChargeKind = z.enum([
  'FREIGHT',
  'INSURANCE',
  'CUSTOMS_DUTY',
  /** Solidarity contribution, safeguard duty, formalities. */
  'CUSTOMS_OTHER',
  /** Advance on income tax, taken by customs on goods for resale. Never a cost. */
  'INCOME_TAX_ADVANCE',
  'TRANSIT',
  'PORT',
  'DEMURRAGE',
  'BANK_FEE',
  'INLAND_TRANSPORT',
  'OTHER',
]);
export type ImportChargeKind = z.infer<typeof importChargeKind>;
export const allocationKey = z.enum(['VALUE', 'WEIGHT', 'VOLUME', 'QUANTITY']);
export type AllocationKey = z.infer<typeof allocationKey>;

const summaryShape = {
  id: uuid,
  /** Our reference: `IMP-2026-0001`. */
  number: z.string(),
  status: importStatus,
  supplierId: uuid,
  supplierName: z.string(),
  incoterm,
  currencyCode: z.string(),
  d10Number: z.string().nullable(),
  arrivedOn: fiscalDate.nullable(),
  receivedOn: fiscalDate.nullable(),
  /** Goods, in the currency of the file and in dinars. */
  goodsForeign: decimalString,
  goodsDzd: decimalString,
  chargesDzd: decimalString,
  landedDzd: decimalString,
  /** Landed cost divided by the price of the goods. Null without goods. */
  coefficient: decimalString.nullable(),
  /** Charges whose paper has not arrived. */
  estimateCount: z.int(),
  createdAt: instant,
  version,
};
export const importFileSummary = z.object(summaryShape);
export type ImportFileSummary = z.infer<typeof importFileSummary>;

export const importInvoiceLine = z.object({
  id: uuid,
  lineNo: z.int(),
  productId: uuid,
  sku: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  hsCode: z.string().nullable(),
  packagingId: uuid.nullable(),
  packagingNameFr: z.string().nullable(),
  packagingNameAr: z.string().nullable(),
  packagingQuantity: decimalString,
  /** In base units. */
  quantity: decimalString,
  baseUnit: z.string(),
  /** For one packaging. */
  unitPriceForeign: decimalString,
  amountForeign: decimalString,
  amountDzd: decimalString,
  /** Of the whole line. */
  weightKg: decimalString.nullable(),
  volumeM3: decimalString.nullable(),
  /** Goods that follow lots are refused at the reception without a lot and its date. */
  tracksLots: gated(z.boolean(), lots),
  lotNumber: gated(z.string().nullable(), lots),
  productionDate: gated(fiscalDate.nullable(), lots),
  expiryDate: gated(fiscalDate.nullable(), lots),
  /** The charges this line carries, then what it costs. Null while a measure is missing. */
  chargesDzd: decimalString.nullable(),
  landedDzd: decimalString.nullable(),
  /** For one base unit. */
  landedUnitCost: decimalString.nullable(),
  coefficient: decimalString.nullable(),
});
export type ImportInvoiceLine = z.infer<typeof importInvoiceLine>;
export const importInvoice = z.object({
  id: uuid,
  number: z.string(),
  invoiceDate: fiscalDate,
  dueDate: fiscalDate.nullable(),
  currencyCode: z.string(),
  exchangeRate: z.string(),
  amountForeign: decimalString,
  amountDzd: decimalString,
  fileId: uuid.nullable(),
  /** The supplier invoice made from it when the goods were received. */
  purchaseDocumentId: uuid.nullable(),
  purchaseNumber: z.string().nullable(),
  /** After the reception. Null before it. */
  payment: z
    .object({
      remaining: decimalString,
      /** Payments of this supplier that settle nothing yet. */
      unallocated: decimalString,
      /** Loss (positive) or gain (negative), once settled. */
      exchangeDifference: decimalString.nullable(),
    })
    .nullable(),
  lines: z.array(importInvoiceLine),
});
export type ImportInvoice = z.infer<typeof importInvoice>;

export const importCharge = z.object({
  id: uuid,
  /** `TVA_NOT_RECOVERED` is added by the server when a TVA cannot be deducted. */
  kind: z.enum([...importChargeKind.options, 'TVA_NOT_RECOVERED']),
  label: z.string(),
  amountForeign: decimalString,
  amountDzd: decimalString,
  tvaCode: z.string().nullable(),
  /** Enters the landed cost. */
  isCapitalised: z.boolean(),
  allocationKey,
});
export type ImportCharge = z.infer<typeof importCharge>;
export const importChargeDocument = z.object({
  id: uuid,
  kind: z.enum(['CUSTOMS', 'SUPPLIER']),
  status: z.enum(['ESTIMATE', 'POSTED', 'CANCELLED']),
  partnerId: uuid.nullable(),
  partnerName: z.string().nullable(),
  /** The number on the paper. For customs, the number of the declaration. */
  number: z.string().nullable(),
  documentDate: fiscalDate.nullable(),
  dueDate: fiscalDate.nullable(),
  currencyCode: z.string(),
  exchangeRate: z.string(),
  charges: z.array(importCharge),
  taxes: z.array(
    z.object({ tvaCode: z.string(), baseHt: decimalString, tvaAmount: decimalString }),
  ),
  totalHt: decimalString,
  totalTva: decimalString,
  totalTtc: decimalString,
  purchaseDocumentId: uuid.nullable(),
  purchaseNumber: z.string().nullable(),
});
export type ImportChargeDocument = z.infer<typeof importChargeDocument>;

export const importFile = z.object({
  ...summaryShape,
  warehouseId: uuid.nullable(),
  domiciliationNo: z.string().nullable(),
  bankName: z.string().nullable(),
  d10Date: fiscalDate.nullable(),
  customsOffice: z.string().nullable(),
  /** The rate of the declaration, which is often not the rate of the invoice. */
  customsRate: z.string().nullable(),
  billOfLading: z.string().nullable(),
  containerNumbers: z.array(z.string()),
  originCountry: z.string().nullable(),
  shippedOn: fiscalDate.nullable(),
  clearedOn: fiscalDate.nullable(),
  notes: z.string().nullable(),
  invoices: z.array(importInvoice),
  chargeDocuments: z.array(importChargeDocument),
  /** What each kind of charge adds to the cost, largest first. */
  chargesByKind: z.array(
    z.object({ kind: importCharge.shape.kind, amount: decimalString, isEstimated: z.boolean() }),
  ),
  /** Lines without the weight or volume that a charge is shared by. */
  missingMeasures: z.array(z.object({ lineId: uuid, measure: z.enum(['WEIGHT', 'VOLUME']) })),
  /** Landed cost that stock does not hold yet. Zero before the reception. */
  toCarry: decimalString,
  /** True even when the total did not change but its share between products did. */
  needsCarrying: z.boolean(),
  costings: z.array(
    z.object({
      id: uuid,
      costedOn: fiscalDate,
      by: z.string().nullable(),
      totalCost: decimalString,
      stockPart: decimalString,
      /** Belongs to goods already sold: a cost of the month, not of the stock. */
      soldPart: decimalString,
    }),
  ),
});
export type ImportFile = z.infer<typeof importFile>;

const header = z.object({
  supplierId: uuid,
  incoterm,
  currencyCode: currency,
  /** The default warehouse when left out. */
  warehouseId: uuid.nullable().optional(),
  domiciliationNo: text(80),
  bankName: text(120),
  d10Number: text(80),
  d10Date: day,
  customsOffice: text(120),
  customsRate: rate.nullable().optional(),
  billOfLading: text(80),
  containerNumbers: z.array(z.string().trim().toUpperCase().min(1).max(20)).max(200).optional(),
  originCountry: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
  shippedOn: day,
  arrivedOn: day,
  clearedOn: day,
  notes: text(4000),
});
/** An invoice and its lines, saved whole. */
const invoiceInput = z.object({
  number: z.string().trim().min(1).max(80),
  invoiceDate: fiscalDate,
  dueDate: day,
  /** From the currency of the file. */
  exchangeRate: rate,
  /** The scan, uploaded first with `files.upload`. */
  fileId: uuid.nullable().optional(),
  lines: z
    .array(
      z.object({
        productId: uuid,
        packagingId: uuid.nullable().optional(),
        quantity: positiveDecimalString,
        unitPriceForeign: positiveDecimalString,
        hsCode: text(20),
        /** Of the whole line. Taken from the packaging when left out. */
        weightKg: positiveDecimalString.nullable().optional(),
        volumeM3: positiveDecimalString.nullable().optional(),
        lotNumber: gated(text(80), lots),
        productionDate: gated(day, lots),
        expiryDate: gated(day, lots),
      }),
    )
    .min(1)
    .max(500),
});
/** A paper with its charges, saved whole. Kept as an estimate until it is posted. */
const chargeDocumentInput = z.object({
  kind: z.enum(['CUSTOMS', 'SUPPLIER']),
  partnerId: uuid.nullable().optional(),
  number: text(80),
  documentDate: day,
  dueDate: day,
  currencyCode: currency.default('DZD'),
  exchangeRate: rate.default('1'),
  charges: z
    .array(
      z.object({
        kind: importChargeKind,
        label: z.string().trim().min(1).max(240),
        amount: positiveDecimalString,
        /** Exempt when left out. Ignored for customs, whose TVA has its own base. */
        tvaCode: z.string().max(20).nullable().optional(),
        /** An advance on income tax is never part of the cost. */
        isCapitalised: z.boolean().default(true),
        allocationKey: allocationKey.default('VALUE'),
      }),
    )
    .min(1)
    .max(60),
  /**
   * In dinars, as printed. Required for customs, whose base includes the value of the goods.
   * For a supplier it is computed when left out. Accepted within one dinar per rate.
   */
  taxes: z
    .array(
      z.object({
        tvaCode: z.string().max(20),
        baseHt: positiveDecimalString,
        tvaAmount: positiveDecimalString,
      }),
    )
    .max(10)
    .optional(),
});

const base = '/api/v1/import-files';
const partParams = z.strictObject({ id: uuid, partId: uuid });
const versionOnly = z.object({ version });

export const importFiles = {
  list: endpoint({
    id: 'importFiles.list',
    method: 'GET',
    path: base,
    access: read,
    query: pageQuery.extend({
      /** `ACTIVE`: still in work. */
      state: z.enum(['ACTIVE', 'CLOSED', 'CANCELLED', 'ALL']).default('ACTIVE'),
      supplierId: uuid.optional(),
    }),
    response: pageOf(importFileSummary),
  }),
  get: endpoint({
    id: 'importFiles.get',
    method: 'GET',
    path: `${base}/:id`,
    access: read,
    params: idParams,
    response: importFile,
  }),
  create: endpoint({
    id: 'importFiles.create',
    method: 'POST',
    path: base,
    access: manage,
    body: header,
    response: importFile,
    status: 201,
    idempotent: true,
  }),
  /** Fields left out stay as they are. Supplier, currency and warehouse are fixed by the reception. */
  update: endpoint({
    id: 'importFiles.update',
    method: 'PATCH',
    path: `${base}/:id`,
    access: manage,
    params: idParams,
    body: header.partial().extend({ version }),
    response: importFile,
  }),
  cancel: endpoint({
    id: 'importFiles.cancel',
    method: 'POST',
    path: `${base}/:id/cancel`,
    access: manage,
    params: idParams,
    body: z.object({ version, reason }),
    response: importFile,
  }),

  addInvoice: endpoint({
    id: 'importFiles.addInvoice',
    method: 'POST',
    path: `${base}/:id/invoices`,
    access: manage,
    params: idParams,
    body: invoiceInput.extend({ version }),
    response: importFile,
    status: 201,
    idempotent: true,
  }),
  updateInvoice: endpoint({
    id: 'importFiles.updateInvoice',
    method: 'PUT',
    path: `${base}/:id/invoices/:partId`,
    access: manage,
    params: partParams,
    body: invoiceInput.extend({ version }),
    response: importFile,
  }),
  removeInvoice: endpoint({
    id: 'importFiles.removeInvoice',
    method: 'POST',
    path: `${base}/:id/invoices/:partId/remove`,
    access: manage,
    params: partParams,
    body: versionOnly,
    response: importFile,
  }),

  addCharges: endpoint({
    id: 'importFiles.addCharges',
    method: 'POST',
    path: `${base}/:id/charge-documents`,
    access: manage,
    params: idParams,
    body: chargeDocumentInput.extend({ version }),
    response: importFile,
    status: 201,
    idempotent: true,
  }),
  updateCharges: endpoint({
    id: 'importFiles.updateCharges',
    method: 'PUT',
    path: `${base}/:id/charge-documents/:partId`,
    access: manage,
    params: partParams,
    body: chargeDocumentInput.extend({ version }),
    response: importFile,
  }),
  removeCharges: endpoint({
    id: 'importFiles.removeCharges',
    method: 'POST',
    path: `${base}/:id/charge-documents/:partId/remove`,
    access: manage,
    params: partParams,
    body: versionOnly,
    response: importFile,
  }),
  /** The paper is here: records the debt and the TVA, and freezes the charges. */
  postCharges: endpoint({
    id: 'importFiles.postCharges',
    method: 'POST',
    path: `${base}/:id/charge-documents/:partId/post`,
    access: validate,
    params: partParams,
    body: versionOnly,
    response: importFile,
    idempotent: true,
  }),
  /** Undoes a posted paper with a full credit note. Its charges leave the cost. */
  cancelCharges: endpoint({
    id: 'importFiles.cancelCharges',
    method: 'POST',
    path: `${base}/:id/charge-documents/:partId/cancel`,
    access: validate,
    params: partParams,
    body: z.object({ version, reason }),
    response: importFile,
    idempotent: true,
  }),

  /** All goods enter stock at the landed cost known now, and the foreign supplier is owed. */
  receive: endpoint({
    id: 'importFiles.receive',
    method: 'POST',
    path: `${base}/:id/receive`,
    access: validate,
    params: idParams,
    body: versionOnly,
    response: importFile,
    idempotent: true,
  }),
  /** Carries to stock what the landed cost gained or lost since the last time. */
  carryCost: endpoint({
    id: 'importFiles.carryCost',
    method: 'POST',
    path: `${base}/:id/allocate`,
    access: validate,
    params: idParams,
    body: versionOnly,
    response: importFile,
    idempotent: true,
  }),
  close: endpoint({
    id: 'importFiles.close',
    method: 'POST',
    path: `${base}/:id/close`,
    access: validate,
    params: idParams,
    body: versionOnly,
    response: importFile,
  }),
  /** A charge that arrives late opens the file again. */
  reopen: endpoint({
    id: 'importFiles.reopen',
    method: 'POST',
    path: `${base}/:id/reopen`,
    access: validate,
    params: idParams,
    body: z.object({ version, reason }),
    response: importFile,
  }),
  /**
   * What is left on the invoice after the bank paid it is a gain, and what the bank took beyond it
   * is a loss. It never changes the landed cost.
   */
  settleExchange: endpoint({
    id: 'importFiles.settleExchange',
    method: 'POST',
    path: `${base}/:id/invoices/:partId/settle-exchange`,
    access: validate,
    params: partParams,
    body: z.object({
      version,
      /** The difference the user saw and agreed to. Refused when it has changed. */
      amount: decimalString,
    }),
    response: importFile,
    idempotent: true,
  }),
};

/** What each imported product has cost, reception by reception. Latest first. */
export const landedCosts = {
  list: endpoint({
    id: 'landedCosts.list',
    method: 'GET',
    path: '/api/v1/import-landed-costs',
    access: read,
    query: pageQuery.extend({ productId: uuid.optional() }),
    response: pageOf(
      z.object({
        /** The invoice line. */
        id: uuid,
        importFileId: uuid,
        importNumber: z.string(),
        supplierName: z.string(),
        receivedOn: fiscalDate,
        productId: uuid,
        sku: z.string(),
        nameFr: z.string(),
        nameAr: z.string().nullable(),
        baseUnit: z.string(),
        quantity: decimalString,
        currencyCode: z.string(),
        /** For one base unit. */
        unitPriceForeign: decimalString,
        exchangeRate: z.string(),
        landedUnitCost: decimalString,
        coefficient: decimalString.nullable(),
      }),
    ),
  }),
};

/** Rates already used, to propose one for a new invoice. */
export const exchangeRates = {
  list: endpoint({
    id: 'exchangeRates.list',
    method: 'GET',
    path: '/api/v1/exchange-rates',
    access: read,
    response: z.object({
      currencies: z.array(
        z.object({
          code: z.string(),
          nameFr: z.string(),
          nameAr: z.string(),
          symbol: z.string(),
          /** The last one used for an invoice and for a declaration. */
          invoiceRate: z.object({ date: fiscalDate, rate: z.string() }).nullable(),
          customsRate: z.object({ date: fiscalDate, rate: z.string() }).nullable(),
        }),
      ),
    }),
  }),
};
