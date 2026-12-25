import { z } from 'zod';
import { endpoint } from './endpoint.js';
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
 * Returnable packaging: crates, pallets, bottles. A deposit is owed with the invoice, is never
 * part of the turnover and carries no TVA. Balances count what a partner holds of ours: positive
 * for a client who has our crates, negative for a supplier whose crates we have.
 */
const gate = { module: 'packaging_deposits' } as const;
const readDeposits = { audience: 'tenant', permission: 'inventory.deposit.read', gate } as const;
const manageDeposits = {
  audience: 'tenant',
  permission: 'inventory.deposit.manage',
  gate,
} as const;
const configure = { audience: 'tenant', permission: 'catalog.product.manage', gate } as const;

const strictlyPositive = positiveDecimalString.refine((v) => /[1-9]/.test(v), 'positive');
/** Nobody returns half a crate. */
const count = z.string().regex(/^[1-9]\d{0,8}(\.0{1,4})?$/, 'whole');

// On documents --------------------------------------------------------------------------

/** Deposits of a sale or a purchase, shown under its lines and outside its HT and TVA. */
export const documentDeposit = z.object({
  returnableId: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  quantity: positiveDecimalString,
  unitDeposit: positiveDecimalString,
  amount: positiveDecimalString,
});
export type DocumentDeposit = z.infer<typeof documentDeposit>;
/** Replaces what the lines call for. An empty list: goods without returnable packaging. */
export const documentDepositInput = z
  .array(
    z.object({
      returnableId: uuid,
      quantity: count,
      /** The current deposit when left out. For a purchase, what the supplier charges. */
      unitDeposit: positiveDecimalString.optional(),
    }),
  )
  .max(50);

// Kinds of packaging --------------------------------------------------------------------

export const returnable = z.object({
  id: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  /** For one. Zero: counted, never charged. */
  depositAmount: positiveDecimalString,
  isArchived: z.boolean(),
  version,
});
export type Returnable = z.infer<typeof returnable>;
const returnableInput = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._-]{0,29}$/),
  nameFr: z.string().trim().min(1).max(120),
  nameAr: z.string().trim().max(120).nullable().optional(),
  depositAmount: positiveDecimalString,
});
const productReturnable = z.object({
  packagingId: uuid,
  returnableId: uuid,
  /** Returnables that go with one of this packaging: 1 crate per carton. */
  quantity: strictlyPositive,
});

export const returnables = {
  list: endpoint({
    id: 'returnables.list',
    method: 'GET',
    path: '/api/v1/returnables',
    access: { audience: 'tenant', gate },
    query: z.strictObject({ archived: z.enum(['true', 'false']).default('false') }),
    response: z.object({ items: z.array(returnable) }),
  }),
  create: endpoint({
    id: 'returnables.create',
    method: 'POST',
    path: '/api/v1/returnables',
    access: configure,
    body: returnableInput,
    response: returnable,
    status: 201,
    idempotent: true,
  }),
  /** A new deposit applies to later documents. What is already held keeps its value. */
  update: endpoint({
    id: 'returnables.update',
    method: 'PATCH',
    path: '/api/v1/returnables/:id',
    access: configure,
    params: idParams,
    body: returnableInput
      .omit({ code: true })
      .partial()
      .extend({ isArchived: z.boolean().optional(), version }),
    response: returnable,
  }),
  ofProduct: endpoint({
    id: 'returnables.ofProduct',
    method: 'GET',
    path: '/api/v1/products/:id/returnables',
    access: { audience: 'tenant', permission: 'catalog.product.read', gate },
    params: idParams,
    response: z.object({ items: z.array(productReturnable) }),
  }),
  /** Replaces the whole list of the product. */
  setOfProduct: endpoint({
    id: 'returnables.setOfProduct',
    method: 'PUT',
    path: '/api/v1/products/:id/returnables',
    access: configure,
    params: idParams,
    body: z.object({ items: z.array(productReturnable).max(50) }),
    response: z.object({ items: z.array(productReturnable) }),
  }),
};

// Balances and movements ----------------------------------------------------------------

export const depositBalance = z.object({
  returnableId: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  quantity: decimalString,
  amount: decimalString,
});
export const partnerDeposits = z.object({
  partnerId: uuid,
  partnerCode: z.string(),
  partnerName: z.string(),
  isClient: z.boolean(),
  isSupplier: z.boolean(),
  /** Sum of the deposits, signed like the quantities. */
  amount: decimalString,
  items: z.array(depositBalance),
});
export type PartnerDeposits = z.infer<typeof partnerDeposits>;

export const depositFlow = z.enum([
  'OUT_TO_PARTNER',
  'RETURNED_BY_PARTNER',
  'IN_FROM_PARTNER',
  'RETURNED_TO_PARTNER',
  'LOSS_CHARGED',
  'ADJUSTMENT',
  'REVERSAL',
]);
export const depositMovement = z.object({
  id: uuid,
  partnerId: uuid,
  partnerName: z.string(),
  returnableId: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  flow: depositFlow,
  quantity: decimalString,
  unitDeposit: positiveDecimalString,
  amount: decimalString,
  date: fiscalDate,
  /** Number of the sale or purchase behind it. */
  reference: z.string().nullable(),
  salesDocumentId: uuid.nullable(),
  purchaseDocumentId: uuid.nullable(),
  note: z.string().nullable(),
  reversesId: uuid.nullable(),
  reversedById: uuid.nullable(),
  createdBy: z.string().nullable(),
  createdAt: instant,
});
export type DepositMovement = z.infer<typeof depositMovement>;

export const packagingDeposits = {
  balances: endpoint({
    id: 'packagingDeposits.balances',
    method: 'GET',
    path: '/api/v1/packaging-deposits',
    access: readDeposits,
    query: pageQuery.extend({
      /** `ours`: our packaging, held by others. `theirs`: packaging of suppliers that we hold. */
      show: z.enum(['all', 'ours', 'theirs']).default('all'),
      returnableId: uuid.optional(),
    }),
    response: pageOf(partnerDeposits),
  }),
  ofPartner: endpoint({
    id: 'packagingDeposits.ofPartner',
    method: 'GET',
    path: '/api/v1/partners/:id/deposit-balance',
    access: readDeposits,
    params: idParams,
    response: partnerDeposits,
  }),
  /** Newest first. */
  movements: endpoint({
    id: 'packagingDeposits.movements',
    method: 'GET',
    path: '/api/v1/packaging-deposits/movements',
    access: readDeposits,
    query: pageQuery.extend({
      partnerId: uuid.optional(),
      returnableId: uuid.optional(),
      from: fiscalDate.optional(),
      to: fiscalDate.optional(),
    }),
    response: pageOf(depositMovement),
  }),
  /**
   * Packaging that moves without goods.
   * `CLIENT_RETURN`: empties come back, and the client's account is credited.
   * `SUPPLIER_RETURN`: we give back theirs, and we owe the supplier less.
   * `LOSS`: they will not come back. The holder's deposit is kept, so no account changes.
   * `ADJUSTMENT`: signed. The balance at the start, or a correction. No account changes.
   */
  record: endpoint({
    id: 'packagingDeposits.record',
    method: 'POST',
    path: '/api/v1/packaging-deposits/movements',
    access: manageDeposits,
    body: z.object({
      partnerId: uuid,
      kind: z.enum(['CLIENT_RETURN', 'SUPPLIER_RETURN', 'LOSS', 'ADJUSTMENT']),
      lines: z
        .array(
          z.object({
            returnableId: uuid,
            /** Positive, except for an adjustment. */
            quantity: z.string().regex(/^-?[1-9]\d{0,8}(\.0{1,4})?$/, 'whole'),
            /** Adjustment only. The current deposit when left out. */
            unitDeposit: positiveDecimalString.optional(),
          }),
        )
        .min(1)
        .max(50),
      /** Required for a loss and an adjustment. */
      note: reason.optional(),
    }),
    response: z.object({ balance: partnerDeposits, movements: z.array(depositMovement) }),
    status: 201,
    idempotent: true,
  }),
  /** Undoes a movement recorded by hand, and its credit. A document is undone by its avoir. */
  reverse: endpoint({
    id: 'packagingDeposits.reverse',
    method: 'POST',
    path: '/api/v1/packaging-deposits/movements/:id/reverse',
    access: manageDeposits,
    params: idParams,
    body: z.object({ reason }),
    response: z.object({ balance: partnerDeposits, movements: z.array(depositMovement) }),
    status: 201,
    idempotent: true,
  }),
};
