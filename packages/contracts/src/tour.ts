import { z } from 'zod';
import { entitlementSnapshot } from './entitlements.js';
import { decimalString, fiscalDate, instant, positiveDecimalString, uuid } from './primitives.js';
import { counter, sha256 } from './sync.js';

/**
 * Everything a van needs to work a whole tour without a network. The office prepares it, the
 * device only reads it. Prices are already resolved per client: which list applies is decided in
 * one place, the catalogue module, and never again on the phone. Costs and margins are never sent.
 */

const nullableText = z.string().nullable();

/** A legal identity as it is printed on a document. */
export const legalParty = z.object({
  id: uuid,
  legalName: z.string(),
  legalNameAr: nullableText,
  tradeName: nullableText,
  legalForm: nullableText,
  activity: nullableText,
  shareCapital: decimalString.nullable(),
  rc: nullableText,
  nif: nullableText,
  nis: nullableText,
  ai: nullableText,
  address: nullableText,
  addressAr: nullableText,
  phone: nullableText,
});
export type LegalParty = z.infer<typeof legalParty>;

export const tourCompany = legalParty.extend({
  /** Allows a BL to stand in for an invoice (decree 05-468, arts. 14 to 17). */
  blAuthorization: z.object({ number: z.string(), date: fiscalDate }).nullable(),
  vanIssueMode: z.enum(['BL_THEN_FACTURE', 'DIRECT_FACTURE']),
});

export type TourCompany = z.infer<typeof tourCompany>;

export const vanDocumentType = z.enum([
  'BL',
  'FACTURE',
  'PAYMENT_RECEIPT',
  'PAYMENT_OUT',
  'STOCK_OPERATION',
]);
export type VanDocumentType = z.infer<typeof vanDocumentType>;

/** A number series only this device writes to. */
export const deviceSeries = z.object({
  id: uuid,
  documentType: vanDocumentType,
  prefix: z.string(),
  seriesCode: z.string(),
  fiscalYear: z.int(),
  padding: z.int().min(1).max(12),
  /** Last number the office knows. The device continues from its own counter when it has one. */
  lastValue: counter,
  lastIssueDate: fiscalDate.nullable(),
});
export type DeviceSeries = z.infer<typeof deviceSeries>;

export const tourDevice = z.object({
  nodeId: uuid,
  /** Printed in its numbers: `V03`. */
  code: z.string(),
  chain: z.object({ chainId: uuid, sequenceNo: counter, recordHash: sha256 }),
  /** This year's series, and next year's when the tour may last past 31 December. */
  series: z.array(deviceSeries),
});

export type TourDevice = z.infer<typeof tourDevice>;

export const legalRulesetData = z.object({
  id: uuid,
  code: z.string(),
  version: z.int(),
  legalReference: z.string(),
  effectiveFrom: fiscalDate,
  effectiveTo: fiscalDate.nullable(),
  contentSha256: sha256,
  tvaRates: z.array(
    z.object({
      code: z.string(),
      rate: z.string(),
      isExempt: z.boolean(),
      legalMentionFr: nullableText,
      legalMentionAr: nullableText,
    }),
  ),
  stampBrackets: z.array(
    z.object({
      lowerExclusive: z.string(),
      upperInclusive: nullableText,
      dutyPerTranche: z.string(),
    }),
  ),
  irgBrackets: z.array(
    z.object({ lowerExclusive: z.string(), upperInclusive: nullableText, rate: z.string() }),
  ),
  contributionRates: z.array(
    z.object({
      scheme: z.string(),
      payer: z.enum(['EMPLOYEE', 'EMPLOYER']),
      rate: z.string(),
      baseCode: z.string(),
    }),
  ),
  paymentModes: z.array(
    z.object({ mode: z.string(), isStampable: z.boolean(), requiresReference: z.boolean() }),
  ),
  parameters: z.array(
    z.object({
      key: z.string(),
      valueNumeric: nullableText,
      valueText: nullableText,
      legalReference: nullableText,
      confidence: z.enum(['A', 'B', 'C']),
    }),
  ),
  g50Lines: z.array(
    z.object({
      internalKey: z.string(),
      officialCode: nullableText,
      labelFr: z.string(),
      labelAr: z.string(),
      position: z.int(),
    }),
  ),
});

export const tourPackaging = z.object({
  id: uuid,
  labelFr: z.string(),
  labelAr: nullableText,
  /** Base units in one of this packaging: 24 for a carton of 24. */
  factor: z.string(),
  isBase: z.boolean(),
  barcodes: z.array(z.string()),
});
export type TourPackaging = z.infer<typeof tourPackaging>;

export const tourProduct = z.object({
  id: uuid,
  sku: z.string(),
  nameFr: z.string(),
  nameAr: nullableText,
  tvaCode: z.string(),
  /** False: base quantities are whole numbers. */
  allowsDecimals: z.boolean(),
  /** What the driver normally sells. */
  salesPackagingId: uuid,
  packagings: z.array(tourPackaging).min(1),
});
export type TourProduct = z.infer<typeof tourProduct>;

/** The prices of one group of clients. Clients who pay the same share one tariff. */
export const tariff = z.object({
  id: z.string(),
  products: z.array(
    z.object({
      productId: uuid,
      /**
       * Which list wins is already decided. For the packaging that is sold, the last row whose
       * quantity is reached applies.
       */
      prices: z.array(
        z.object({
          id: uuid.nullable(),
          packagingId: uuid,
          /** In units of that packaging. */
          minQuantity: positiveDecimalString,
          unitPriceHt: positiveDecimalString,
          discountRate: z.string(),
        }),
      ),
      /** Promotions already known to concern this product, these clients and this day. */
      offers: z.array(
        z.object({
          promotionId: uuid,
          kind: z.enum(['FREE_UNITS', 'PERCENT_DISCOUNT', 'AMOUNT_DISCOUNT']),
          /** Packaging that is counted. Null: base units. */
          countedPackagingId: uuid.nullable(),
          buyQuantity: positiveDecimalString,
          isRepeatable: z.boolean(),
          discountValue: positiveDecimalString.nullable(),
          free: z
            .object({ productId: uuid, packagingId: uuid, quantity: positiveDecimalString })
            .nullable(),
        }),
      ),
    }),
  ),
});
export type Tariff = z.infer<typeof tariff>;

export const openItem = z.object({
  /** The debt entry a collection is matched with. */
  entryId: uuid,
  /** Null for a debt older than the system, which a payment cannot name. */
  documentId: uuid.nullable(),
  reference: z.string(),
  date: fiscalDate,
  dueDate: fiscalDate.nullable(),
  amount: decimalString,
  remaining: decimalString,
});
export type OpenItem = z.infer<typeof openItem>;

export const tourClient = legalParty.extend({
  code: z.string(),
  kind: z.enum(['COMPANY', 'INDIVIDUAL', 'PUBLIC_BODY', 'FOREIGN']),
  /** Needed to deliver on BL and invoice later. */
  isRegular: z.boolean(),
  isBlocked: z.boolean(),
  flaggedForBouncedCheck: z.boolean(),
  tariffId: z.string(),
  priceTierId: uuid.nullable(),
  paymentTermDays: z.int(),
  /** Null: no ceiling. */
  creditLimit: decimalString.nullable(),
  blocksOnCreditLimit: z.boolean(),
  /** Invoices and uninvoiced BLs, less payments, at loading. */
  owed: decimalString,
  /** Checks and drafts received but not yet cashed. They still count against the ceiling. */
  pendingInstruments: positiveDecimalString,
  openItems: z.array(openItem),
  /** Place in the tour. Null: known client, not on today's route. */
  position: z.int().nullable(),
  /** Set when the office prepared something for this visit. */
  note: nullableText,
});
export type TourClient = z.infer<typeof tourClient>;

export const loadLine = z.object({
  productId: uuid,
  packagingId: uuid,
  packagingQuantity: positiveDecimalString,
  /** In base units. */
  quantity: positiveDecimalString,
  lotId: uuid.nullable(),
  lotNumber: nullableText,
  expiryDate: fiscalDate.nullable(),
});
export type LoadLine = z.infer<typeof loadLine>;

export const tourStatus = z.enum([
  'PLANNED',
  'LOADED',
  'OPEN',
  'RETURNED',
  'RECONCILED',
  'CANCELLED',
]);
export type TourStatus = z.infer<typeof tourStatus>;

export const tourPlan = z.object({
  id: uuid,
  number: z.string(),
  status: tourStatus,
  tourDate: fiscalDate,
  /** Selling stops after this instant until the device has synchronised. */
  mustSyncBy: instant,
  route: z.object({ id: uuid, name: z.string() }).nullable(),
  driver: z.object({
    id: uuid,
    /** The account every action of this tour is recorded under. */
    userId: uuid,
    fullName: z.string(),
    /** Printed on a BL that stands in for an invoice (decree 05-468, art. 15). */
    idNumber: nullableText,
  }),
  vehicle: z.object({ id: uuid, plate: z.string(), label: nullableText }),
  warehouse: z.object({ id: uuid, code: z.string(), name: z.string() }),
  cashbox: z.object({
    id: uuid,
    code: z.string(),
    openingBalance: decimalString,
    /** Last closing of this cashbox. */
    lastZNumber: counter,
    lastClosedOn: fiscalDate.nullable(),
    cumulativeSalesTtc: decimalString,
  }),
  /** Where checks go. They never enter the cashbox. Null: this company takes no checks. */
  checkPortfolio: z.object({ id: uuid, code: z.string() }).nullable(),
  /** The slip that travels with the goods: `BT-2027-000012`. */
  loadingSlip: z.object({ transferId: uuid, number: z.string(), date: fiscalDate }),
  load: z.array(loadLine),
});
export type TourPlan = z.infer<typeof tourPlan>;

export const expenseCategory = z.object({
  id: uuid,
  nameFr: z.string(),
  nameAr: nullableText,
});

/** The parts of the preparation. Each has its own hash, so only what changed travels. */
export const tourSections = z.object({
  company: tourCompany,
  device: tourDevice,
  features: entitlementSnapshot,
  rulesets: z.array(legalRulesetData),
  products: z.array(tourProduct),
  tariffs: z.array(tariff),
  clients: z.array(tourClient),
  expenseCategories: z.array(expenseCategory),
  tour: tourPlan.nullable(),
});
export type TourSections = z.infer<typeof tourSections>;
export type TourSection = keyof TourSections;
export const TOUR_SECTIONS = Object.keys(tourSections.shape) as TourSection[];
