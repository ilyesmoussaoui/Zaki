import { z } from 'zod';
import { decimalString, fiscalDate, uuid } from './primitives.js';

/**
 * Events written in the outbox when a legal record is validated, and read by accounting,
 * alerts and synchronisation. The producer fills them from the figures it has just frozen, so
 * a reader never queries another module's tables.
 *
 * Amounts are dinars as strings. An avoir carries positive amounts and its own document type.
 */
const header = {
  /** Fiscal date of the record. */
  date: fiscalDate,
  number: z.string().nullable(),
  label: z.string(),
};
const partner = { partnerId: uuid, partnerName: z.string() };
/** SCF account, when the line, category or rubrique names one. */
const accountCode = z.string().nullable();

export const EVENTS = {
  /** `FACTURE` and `AVOIR`. A BL has no accounting effect until it is invoiced. */
  'sales.document.validated.v1': z.object({
    ...header,
    ...partner,
    documentType: z.enum(['FACTURE', 'AVOIR']),
    avoirReason: z.string().nullable(),
    dueDate: fiscalDate.nullable(),
    goodsHt: decimalString,
    servicesHt: decimalString,
    tva: decimalString,
    packagingDeposit: decimalString,
    ttc: decimalString,
  }),
  /**
   * goodsHt + charges + tvaDeductible + tvaCapitalGoods + tvaNonDeductible + stampDuty +
   * packagingDeposit = ttc. No amount is repeated: TVA on equipment is not in tvaDeductible.
   */
  'purchasing.document.validated.v1': z.object({
    ...header,
    ...partner,
    documentType: z.enum(['FACTURE_FOURNISSEUR', 'AVOIR_FOURNISSEUR']),
    supplierNumber: z.string().nullable(),
    dueDate: fiscalDate.nullable(),
    /** What enters stock. */
    goodsHt: decimalString,
    charges: z.array(z.object({ accountCode, ht: decimalString })),
    tvaDeductible: decimalString,
    tvaNonDeductible: decimalString,
    tvaCapitalGoods: decimalString,
    stampDuty: decimalString,
    packagingDeposit: decimalString,
    ttc: decimalString,
  }),
  /** The bank paid a foreign supplier at a rate other than the one the invoice was recorded at. */
  'import.exchange.settled.v1': z.object({
    ...header,
    ...partner,
    /** Signed: positive is a loss, negative a gain. */
    amount: decimalString,
  }),
  'inventory.operation.validated.v1': z.object({
    ...header,
    operationType: z.string(),
    /** For `REVERSAL`: the type of the operation it undoes. */
    reversedType: z.string().nullable(),
    /** For `COST_ASSIGNMENT`: the type of the van operation it values, such as `SALE_ISSUE`. */
    valuedType: z.string().nullable().optional(),
    /** Signed sum of the movement values. For `COST_ASSIGNMENT`, the change it brings. */
    value: decimalString,
    /** `COST_REVALUATION`: the part that belongs to goods already sold. */
    soldValue: decimalString,
  }),
  /** A lot with goods left has come within 90, 60 or 30 days of its end, or has passed it. */
  'inventory.lot.expiring.v1': z.object({
    ...header,
    lotId: uuid,
    lotNumber: z.string(),
    productId: uuid,
    sku: z.string(),
    alert: z.enum(['EXPIRED', 'D30', 'D60', 'D90']),
    expiryDate: fiscalDate,
    quantity: decimalString,
  }),
  /**
   * Returnable packaging moved without goods. Deposits on invoices are in the event of the
   * invoice. `accountAmount` is what the partner's account changed by: zero for a loss, whose
   * deposit is kept, and for an adjustment.
   */
  'inventory.deposit.recorded.v1': z.object({
    ...header,
    ...partner,
    side: z.enum(['CUSTOMER', 'SUPPLIER']),
    flow: z.string(),
    reversedFlow: z.string().nullable(),
    /** Signed value of the packaging: positive when the partner holds more of ours. */
    amount: decimalString,
    accountAmount: decimalString,
  }),
  /** One per row of `treasury_transactions`. */
  'treasury.transaction.recorded.v1': z.object({
    ...header,
    kind: z.string(),
    reversedKind: z.string().nullable(),
    direction: z.enum(['IN', 'OUT']),
    mode: z.string(),
    /** Cash really moved, stamp duty included. */
    amount: decimalString,
    stampDuty: decimalString,
    stampCredit: decimalString,
    account: z.object({ id: uuid, kind: z.string(), code: z.string(), name: z.string() }),
    partnerId: uuid.nullable(),
    partnerName: z.string().nullable(),
    instrumentId: uuid.nullable(),
    expense: z
      .object({
        accountCode,
        ht: decimalString,
        tvaDeductible: decimalString,
        tvaNonDeductible: decimalString,
      })
      .nullable(),
  }),
  /** A check moved without moving money, for example endorsed or bounced. */
  'treasury.instrument.changed.v1': z.object({
    ...header,
    ...partner,
    instrumentId: uuid,
    kind: z.enum(['CHEQUE', 'EFFET']),
    direction: z.enum(['RECEIVED', 'ISSUED']),
    fromStatus: z.string().nullable(),
    toStatus: z.string(),
    amount: decimalString,
    endorsedToId: uuid.nullable(),
  }),
  'treasury.day.closed.v1': z.object({
    ...header,
    accountId: uuid,
    accountName: z.string(),
    expected: decimalString,
    counted: decimalString,
    difference: decimalString,
    /** Only centimes that could not be paid in cash: nobody is alerted. */
    isRounding: z.boolean().default(false),
  }),
  /** The office counted a van's cash, and it was not what the van's own records say. */
  'treasury.cash.counted.v1': z.object({
    ...header,
    accountName: z.string(),
    counted: decimalString,
    difference: decimalString,
    isRounding: z.boolean(),
  }),
  'payroll.run.validated.v1': z.object({
    ...header,
    year: z.int(),
    month: z.int().min(1).max(12),
    gross: decimalString,
    irg: decimalString,
    otherDeductions: decimalString,
    net: decimalString,
    contributions: z.array(
      z.object({
        fund: z.enum(['CNAS', 'CACOBATPH']),
        employee: decimalString,
        employer: decimalString,
      }),
    ),
    earningsByAccount: z.array(z.object({ accountCode, amount: decimalString })),
    /** Employer charges the company sets itself, on top of `contributions`. */
    otherChargesByAccount: z.array(z.object({ accountCode, amount: decimalString })),
  }),
  /**
   * tvaCollected + tvaRegularisation - tvaDeductible - creditBroughtForward +
   * creditCarriedForward + stampDuty + irgSalaries + otherPayable = totalPayable.
   */
  'fiscal.g50.filed.v1': z.object({
    ...header,
    /** `YYYY-MM` */
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    tvaCollected: decimalString,
    /** Late entries and equipment included. */
    tvaDeductible: decimalString,
    /** The part of tvaDeductible that comes from equipment. */
    tvaDeductibleCapitalGoods: decimalString,
    tvaRegularisation: decimalString,
    creditBroughtForward: decimalString,
    creditCarriedForward: decimalString,
    tvaPayable: decimalString,
    stampDuty: decimalString,
    irgSalaries: decimalString,
    otherPayable: decimalString,
    totalPayable: decimalString,
  }),
} as const;
export type EventType = keyof typeof EVENTS;
export type EventPayload<T extends EventType> = z.infer<(typeof EVENTS)[T]>;
