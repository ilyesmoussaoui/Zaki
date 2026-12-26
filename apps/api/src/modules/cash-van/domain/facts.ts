import type {
  DailyClosingRecord,
  SalesDocumentRecord,
  StockOperationRecord,
  TreasuryTransactionRecord,
} from '@zaki/fiscal-engine';
import { z } from 'zod';

/**
 * What a phone sends, by envelope type. Hashed text holds no JSON numbers, so counts arrive as
 * digits and are turned back here. Whether a record says what its hash covers is checked against
 * the canonical text, not here.
 */

const uuid = z.uuid();
const date = z.iso.date();
const instant = z.iso.datetime();
const amount = z.string().regex(/^-?\d{1,18}(\.\d{1,12})?$/);
const digits = z.string().regex(/^\d{1,18}$/);
const whole = digits.pipe(z.transform(Number)).pipe(z.int());
const text = z.string().max(4000);
const maybeText = text.nullable();
const maybeId = uuid.nullable();

const party = z.object({
  legalName: text,
  legalNameAr: maybeText,
  legalForm: maybeText,
  activity: maybeText,
  address: text,
  addressAr: maybeText,
  rc: maybeText,
  nif: maybeText,
  nis: maybeText,
  ai: maybeText,
  shareCapital: amount.nullable(),
  phone: maybeText,
  bankAccount: maybeText,
});
const ruleset = z.object({ code: text, version: whole, contentSha256: text });
const owner = { id: uuid, tenantId: uuid, dossierId: uuid };

const salesDocument = z.object({
  ...owner,
  type: z.enum(['BL', 'FACTURE']),
  seriesId: uuid,
  fiscalYear: whole,
  numberValue: digits,
  number: text,
  invoiceKind: z.literal('STANDARD').nullable(),
  avoirKind: z.null(),
  avoirReason: z.null(),
  corrects: z.null(),
  issueDate: date,
  dueDate: date.nullable(),
  validUntil: date.nullable(),
  deliveryDate: date.nullable(),
  periodStart: date.nullable(),
  periodEnd: date.nullable(),
  channel: z.literal('VAN'),
  establishmentId: maybeId,
  partnerId: uuid,
  warehouseId: maybeId,
  salesRepId: maybeId,
  tourId: uuid,
  priceTierId: maybeId,
  paymentMode: maybeText,
  paymentReference: maybeText,
  blAuthorizationNo: maybeText,
  blAuthorizationDate: date.nullable(),
  deliveryAddress: maybeText,
  vehiclePlate: maybeText,
  driverName: maybeText,
  driverIdNumber: maybeText,
  customerOrderRef: maybeText,
  notes: maybeText,
  seller: party,
  buyer: party,
  lines: z
    .array(
      z.object({
        id: uuid,
        lineNo: whole,
        productId: maybeId,
        packagingId: maybeId,
        warehouseId: maybeId,
        description: text,
        descriptionAr: maybeText,
        packagingLabel: maybeText,
        packagingQuantity: amount,
        quantity: amount,
        unitPriceHt: amount,
        discountRate: amount,
        discountAmount: amount,
        isFreeGoods: z.boolean(),
        promotionId: maybeId,
        freeForLineId: maybeId,
        globalDiscountShare: amount,
        lineHt: amount,
        tvaCode: text,
        tvaRate: amount,
        lots: z.array(z.object({ lotId: uuid, quantity: amount })),
        sources: z.array(z.object({ lineId: uuid, quantity: amount })),
      }),
    )
    .min(1),
  taxes: z.array(
    z.object({
      tvaCode: text,
      tvaRate: amount,
      baseHt: amount,
      tvaAmount: amount,
      serviceHt: amount,
      serviceTva: amount,
      exemptionReason: maybeText,
    }),
  ),
  grossHt: amount,
  lineDiscountTotal: amount,
  globalDiscountRate: amount,
  globalDiscountAmount: amount,
  totalHt: amount,
  totalTva: amount,
  totalTtc: amount,
  stampDuty: amount,
  packagingDepositTotal: amount,
  netPayable: amount,
  amountInWordsFr: maybeText,
  amountInWordsAr: maybeText,
  sources: z.array(
    z.object({ kind: z.enum(['CONVERTS', 'INVOICES', 'CORRECTS']), documentId: uuid }),
  ),
  ruleset: ruleset.extend({ id: uuid }),
  validatedById: uuid,
  validatedAt: instant,
}) satisfies z.ZodType<SalesDocumentRecord>;

const stockOperation = z.object({
  ...owner,
  type: z.enum(['SALE_ISSUE', 'SALE_RETURN', 'INVENTORY_COUNT']),
  number: maybeText,
  operationDate: date,
  salesDocumentId: maybeId,
  purchaseDocumentId: z.null(),
  transferId: maybeId,
  inventoryCountId: maybeId,
  reversesId: z.null(),
  reason: maybeText,
  movements: z.array(
    z.object({
      lineNo: whole,
      warehouseId: uuid,
      productId: uuid,
      lotId: maybeId,
      quantity: amount,
      packagingId: maybeId,
      packagingQuantity: amount.nullable(),
      cost: z.null(),
      costOfId: z.null(),
      replacesCostId: z.null(),
      salesLineId: maybeId,
      purchaseLineId: z.null(),
    }),
  ),
  userId: uuid,
}) satisfies z.ZodType<StockOperationRecord>;

const treasuryTransaction = z.object({
  ...owner,
  account: z.object({ id: uuid, code: text }),
  kind: z.enum(['CUSTOMER_RECEIPT', 'EXPENSE', 'CASH_DIFFERENCE']),
  direction: z.enum(['IN', 'OUT']),
  method: z.enum(['CASH', 'CHECK']),
  amount,
  balanceAfter: amount.nullable(),
  transactionDate: date,
  occurredAt: instant,
  reference: maybeText,
  label: text,
  payment: z
    .object({
      id: uuid,
      number: text,
      date,
      partnerId: maybeId,
      expenseId: maybeId,
      groupId: maybeId,
      refundOfId: z.null(),
      amount,
      stampBase: amount,
      stampTranches: whole,
      stampRate: amount,
      stampDutyBeforeCap: amount,
      stampDuty: amount,
      stampCredit: amount,
      cashLimitReason: maybeText,
    })
    .nullable(),
  allocations: z.array(z.never()),
  instrument: z
    .object({ id: uuid, kind: z.literal('CHEQUE'), number: text, bankName: text, dueDate: date })
    .nullable(),
  stampDuty: amount,
  transferGroupId: z.null(),
  reversesId: z.null(),
  ruleset: ruleset.nullable(),
  userId: uuid,
}) satisfies z.ZodType<TreasuryTransactionRecord>;

export type MoneyFact = z.output<typeof treasuryTransaction>;

const dailyClosing = z.object({
  ...owner,
  nodeId: uuid,
  account: z.object({ id: uuid, code: text }),
  zNumber: digits,
  businessDate: date,
  coversFrom: date,
  openingBalance: amount,
  totalIn: amount,
  totalOut: amount,
  expectedBalance: amount,
  countedBalance: amount,
  difference: amount,
  differenceReason: maybeText,
  denominations: z.record(z.string(), whole).nullable(),
  salesCount: whole,
  avoirCount: whole,
  salesHt: amount,
  salesTtc: amount,
  avoirTtc: amount,
  totalTva: amount,
  totalStampDuty: amount,
  cumulativeSalesTtc: amount,
  firstSequenceNo: digits.nullable(),
  lastSequenceNo: digits.nullable(),
  lines: z.array(
    z.object({
      kind: text,
      key: text,
      count: whole,
      in: amount,
      out: amount,
      tvaBase: amount,
      tvaAmount: amount,
      firstNumber: maybeText,
      lastNumber: maybeText,
    }),
  ),
  closedById: uuid,
  closedAt: instant,
}) satisfies z.ZodType<DailyClosingRecord>;

const visit = z.object({
  id: uuid,
  clientId: uuid,
  position: whole,
  outcome: z.enum(['PENDING', 'SALE', 'COLLECTION_ONLY', 'NO_SALE', 'CLOSED_SHOP', 'SKIPPED']),
  arrivedAt: instant.nullable(),
  leftAt: instant.nullable(),
  gps: z
    .object({
      latitude: z.string().max(20),
      longitude: z.string().max(20),
      accuracy: digits,
      at: instant,
    })
    .nullable(),
  reason: maybeText,
});
export type VisitFact = z.output<typeof visit>;

const receipt = z.object({
  settles: z.array(z.object({ documentId: uuid, amount })),
  transaction: treasuryTransaction,
});
export type ReceiptFact = z.output<typeof receipt>;

const goods = { productId: uuid, lotId: maybeId };
const count = z.object({ count: whole, amount });

export const FACTS = {
  'van.tour_started.v1': z.object({
    tourId: uuid,
    transferId: uuid,
    load: z.array(z.object({ ...goods, sent: amount, found: amount })),
    openingCash: z.object({ planned: amount, found: amount }),
    odometer: whole.nullable(),
  }),
  'van.sale.v1': z.object({
    tourId: uuid,
    visit,
    document: salesDocument,
    stock: stockOperation,
    receipt: receipt.nullable(),
  }),
  'van.collection.v1': z.object({ tourId: uuid, visit, receipt }),
  'van.return.v1': z.object({
    tourId: uuid,
    visit,
    clientId: uuid,
    stock: stockOperation,
    damagedLines: z.array(whole),
  }),
  'van.expense.v1': z.object({
    tourId: uuid,
    transaction: treasuryTransaction,
    categoryId: uuid,
  }),
  'van.visit.v1': z.object({ tourId: uuid, visit }),
  'van.day_closed.v1': z.object({
    tourId: uuid,
    closing: dailyClosing,
    difference: treasuryTransaction.nullable(),
  }),
  'van.tour_closed.v1': z.object({
    tourId: uuid,
    stock: stockOperation,
    counted: z.array(
      z.object({
        ...goods,
        loaded: amount,
        sold: amount,
        free: amount,
        returned: amount,
        damaged: amount,
        expected: amount,
        counted: amount,
      }),
    ),
    checks: z.object({ expected: count, counted: count }),
    closing: dailyClosing,
    difference: treasuryTransaction.nullable(),
    odometer: whole.nullable(),
    reason: maybeText,
    visits: z.array(visit),
  }),
} as const;

export type FactType = keyof typeof FACTS;
export type FactOf<K extends FactType> = z.output<(typeof FACTS)[K]>;
/** One of them, with its type beside it. */
export type Fact = { [K in FactType]: { readonly type: K; readonly data: FactOf<K> } }[FactType];

export const isFactType = (type: string): type is FactType => Object.hasOwn(FACTS, type);

/** Null when the content is not what the type promises. */
export function readFact(type: FactType, payload: unknown): Fact | null {
  const parsed = FACTS[type].safeParse(payload);
  return parsed.success ? ({ type, data: parsed.data } as Fact) : null;
}
