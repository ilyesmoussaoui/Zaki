import { z } from 'zod';
import { factorString } from './catalog.js';
import { endpoint } from './endpoint.js';
import { gated } from './gating.js';
import { lotNumber, lotRef } from './lots.js';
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
 * Warehouses, the stock ledger, counts and transfers. Quantities are in base units unless a
 * `packagingId` sits next to them. Cost fields are null without `inventory.cost.read`.
 */
const readStock = { audience: 'tenant', permission: 'inventory.stock.read' } as const;
const manageWarehouses = { audience: 'tenant', permission: 'inventory.warehouse.manage' } as const;
const multi = { module: 'multi_warehouse' } as const;
const byLot = { module: 'batch_fefo' } as const;

// Warehouses ---------------------------------------------------------------------------

/** VAN belongs to the van module. TRANSIT holds goods between two depots and is never shown. */
export const warehouseKind = z.enum(['DEPOT', 'STORE', 'VAN', 'QUARANTINE']);
export const warehouse = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  nameAr: z.string().nullable(),
  kind: warehouseKind,
  address: z.string().nullable(),
  isDefault: z.boolean(),
  isArchived: z.boolean(),
  /** What the signed-in user may do here. */
  canIssue: z.boolean(),
  canReceive: z.boolean(),
  version,
});
export type Warehouse = z.infer<typeof warehouse>;
const warehouseInput = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/),
  name: z.string().trim().min(1).max(160),
  nameAr: z.string().trim().max(160).nullable().optional(),
  kind: z.enum(['DEPOT', 'STORE', 'QUARANTINE']).default('DEPOT'),
  address: z.string().trim().max(500).nullable().optional(),
});
export const warehouseAccess = z.object({
  warehouseId: uuid,
  canIssue: z.boolean(),
  canReceive: z.boolean(),
});

export const warehouses = {
  /** The warehouses of the current company that the user may see. */
  list: endpoint({
    id: 'warehouses.list',
    method: 'GET',
    path: '/api/v1/warehouses',
    access: { audience: 'tenant' },
    response: z.object({ items: z.array(warehouse) }),
  }),
  /** The first warehouse exists from the start. More need the module, within `max_warehouses`. */
  create: endpoint({
    id: 'warehouses.create',
    method: 'POST',
    path: '/api/v1/warehouses',
    access: { ...manageWarehouses, gate: multi },
    body: warehouseInput,
    response: warehouse,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'warehouses.update',
    method: 'PATCH',
    path: '/api/v1/warehouses/:id',
    access: manageWarehouses,
    params: idParams,
    body: warehouseInput
      .omit({ code: true, kind: true })
      .partial()
      .extend({ isDefault: z.literal(true).optional(), version }),
    response: warehouse,
  }),
  /** Refused while it holds stock, a reservation or an open transfer. Frees a quota slot. */
  archive: endpoint({
    id: 'warehouses.archive',
    method: 'POST',
    path: '/api/v1/warehouses/:id/archive',
    access: { ...manageWarehouses, gate: multi },
    params: idParams,
    body: z.object({ version }),
    response: warehouse,
  }),
  /** An empty list means every warehouse. Tenant owners always have them all. */
  userAccess: endpoint({
    id: 'warehouses.userAccess',
    method: 'GET',
    path: '/api/v1/users/:id/warehouses',
    access: { ...manageWarehouses, gate: multi },
    params: idParams,
    response: z.object({ items: z.array(warehouseAccess) }),
  }),
  setUserAccess: endpoint({
    id: 'warehouses.setUserAccess',
    method: 'PUT',
    path: '/api/v1/users/:id/warehouses',
    access: { ...manageWarehouses, gate: multi },
    params: idParams,
    body: z.object({ items: z.array(warehouseAccess).max(500) }),
    response: z.object({ items: z.array(warehouseAccess) }),
  }),
};

// Levels and movements -----------------------------------------------------------------

const productRef = {
  productId: uuid,
  sku: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  unitCode: z.string(),
};
export const stockLevel = z.object({
  ...productRef,
  onHand: decimalString,
  reserved: decimalString,
  available: decimalString,
  /**
   * On the road between two warehouses, and in none of the figures above. Zero when one
   * warehouse is asked for, or when the user is limited to some.
   */
  inTransit: decimalString,
  /** Company-wide minimum of the product, or that of the warehouse asked for. */
  minQuantity: z.string(),
  isLow: z.boolean(),
  warehouses: z.array(
    z.object({
      warehouseId: uuid,
      onHand: decimalString,
      reserved: decimalString,
      available: decimalString,
    }),
  ),
  pmp: z.string().nullable(),
  /** Company-wide, goods in transit included. */
  stockValue: z.string().nullable(),
});
export type StockLevel = z.infer<typeof stockLevel>;

export const stockOperationType = z.enum([
  'OPENING',
  'PURCHASE_RECEIPT',
  'PURCHASE_RETURN',
  'SALE_ISSUE',
  'SALE_RETURN',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'VAN_LOADING',
  'VAN_UNLOADING',
  'ADJUSTMENT',
  'INVENTORY_COUNT',
  'LOSS',
  'COST_REVALUATION',
  'COST_ASSIGNMENT',
  'REVERSAL',
]);
export type StockOperationType = z.infer<typeof stockOperationType>;

export const stockMovement = z.object({
  id: uuid,
  ...productRef,
  operationId: uuid,
  type: stockOperationType,
  /** Of the operation, or of the document that caused it. */
  reference: z.string().nullable(),
  warehouseId: uuid,
  /** Null for goods without a lot. */
  lot: gated(lotRef.nullable(), byLot),
  packagingId: uuid.nullable(),
  packagingQuantity: z.string().nullable(),
  /** Positive in, negative out. */
  quantity: decimalString,
  /** Company-wide, after this row. */
  quantityAfter: decimalString.nullable(),
  unitCost: z.string().nullable(),
  value: decimalString.nullable(),
  pmpAfter: z.string().nullable(),
  occurredAt: instant,
});
export type StockMovement = z.infer<typeof stockMovement>;

export const stock = {
  levels: endpoint({
    id: 'stock.levels',
    method: 'GET',
    path: '/api/v1/stock-balances',
    access: readStock,
    query: pageQuery.extend({
      warehouseId: uuid.optional(),
      familyId: uuid.optional(),
      /** `low`: at or under the minimum. `negative`: below zero. */
      show: z.enum(['all', 'low', 'negative']).default('all'),
    }),
    response: pageOf(stockLevel),
  }),
  /** The product's card, newest first. */
  movements: endpoint({
    id: 'stock.movements',
    method: 'GET',
    path: '/api/v1/stock-movements',
    access: readStock,
    query: pageQuery.extend({
      productId: uuid.optional(),
      warehouseId: uuid.optional(),
      type: stockOperationType.optional(),
      from: fiscalDate.optional(),
      to: fiscalDate.optional(),
    }),
    response: pageOf(stockMovement),
  }),
  /** Minimums per warehouse. Replaces them all for the product. */
  setThresholds: endpoint({
    id: 'stock.setThresholds',
    method: 'PUT',
    path: '/api/v1/products/:id/stock-thresholds',
    access: { audience: 'tenant', permission: 'catalog.product.manage' },
    params: idParams,
    body: z.object({
      items: z
        .array(
          z.object({
            warehouseId: uuid,
            minQuantity: positiveDecimalString,
            reorderQuantity: positiveDecimalString.nullable().optional(),
            maxQuantity: positiveDecimalString.nullable().optional(),
          }),
        )
        .max(500),
    }),
    response: z.object({
      items: z.array(
        z.object({
          warehouseId: uuid,
          minQuantity: z.string(),
          reorderQuantity: z.string().nullable(),
          maxQuantity: z.string().nullable(),
        }),
      ),
    }),
  }),
};

// Stock operations entered by hand -----------------------------------------------------

/** Goods that follow lots need one with a date. The shelf life of the product can supply it. */
const newLot = z.object({
  lotNumber,
  productionDate: fiscalDate.nullable().optional(),
  expiryDate: fiscalDate.nullable().optional(),
});

export const stockOperation = z.object({
  id: uuid,
  type: stockOperationType,
  status: z.enum(['DRAFT', 'VALIDATED', 'DISCARDED']),
  number: z.string().nullable(),
  operationDate: fiscalDate,
  reason: z.string().nullable(),
  reversesId: uuid.nullable(),
  /** Set once another operation has undone this one. */
  reversedById: uuid.nullable(),
  salesDocumentId: uuid.nullable(),
  purchaseDocumentId: uuid.nullable(),
  transferId: uuid.nullable(),
  inventoryCountId: uuid.nullable(),
  validatedAt: instant.nullable(),
  validatedBy: z.string().nullable(),
  movements: z.array(stockMovement),
});
export type StockOperation = z.infer<typeof stockOperation>;

export const stockOperations = {
  get: endpoint({
    id: 'stockOperations.get',
    method: 'GET',
    path: '/api/v1/stock-operations/:id',
    access: readStock,
    params: idParams,
    response: stockOperation,
  }),
  /**
   * Validated at once, and frozen. OPENING: stock at the start, with its cost. ADJUSTMENT: a
   * signed correction. LOSS: breakage, theft or expiry, always out.
   */
  create: endpoint({
    id: 'stockOperations.create',
    method: 'POST',
    path: '/api/v1/stock-operations',
    access: { audience: 'tenant', permission: 'inventory.stock.adjust' },
    body: z.object({
      type: z.enum(['OPENING', 'ADJUSTMENT', 'LOSS']),
      warehouseId: uuid,
      reason,
      lines: z
        .array(
          z.object({
            productId: uuid,
            packagingId: uuid,
            /** Signed for ADJUSTMENT, positive for the others. */
            quantity: decimalString,
            /**
             * Cost of one packaging, for goods coming in. Required for OPENING. For an
             * adjustment, the current average cost when left out.
             */
            unitCost: positiveDecimalString.optional(),
            /** An existing lot. Goods going out without one leave first expired, first out. */
            lotId: gated(uuid.optional(), byLot),
            /** The lot of goods coming in, created when it is new. */
            newLot: gated(newLot.optional(), byLot),
          }),
        )
        .min(1)
        .max(500),
    }),
    response: stockOperation,
    status: 201,
    idempotent: true,
  }),
  /** Undoes an operation entered by hand. The rest is corrected through its own document. */
  reverse: endpoint({
    id: 'stockOperations.reverse',
    method: 'POST',
    path: '/api/v1/stock-operations/:id/reverse',
    access: { audience: 'tenant', permission: 'inventory.stock.adjust' },
    params: idParams,
    body: z.object({ reason }),
    response: stockOperation,
    status: 201,
    idempotent: true,
  }),
};

// Counts -------------------------------------------------------------------------------

export const inventoryCountStatus = z.enum([
  'DRAFT',
  'COUNTING',
  'REVIEW',
  'VALIDATED',
  'DISCARDED',
]);
export const inventoryCountSummary = z.object({
  id: uuid,
  number: z.string().nullable(),
  warehouseId: uuid,
  status: inventoryCountStatus,
  countDate: fiscalDate,
  isPartial: z.boolean(),
  notes: z.string().nullable(),
  lineCount: z.int(),
  countedCount: z.int(),
  version,
});
export const inventoryCountLine = z.object({
  id: uuid,
  ...productRef,
  /** One line per lot. Null: goods without a lot. */
  lot: gated(lotRef.nullable(), byLot),
  /** What the ledger said when the line was counted. Null without the right to validate. */
  expectedQuantity: decimalString.nullable(),
  countedQuantity: decimalString.nullable(),
  difference: decimalString.nullable(),
  differenceValue: decimalString.nullable(),
  note: z.string().nullable(),
});
export type InventoryCountLine = z.infer<typeof inventoryCountLine>;
const manageCounts = { audience: 'tenant', permission: 'inventory.count.manage' } as const;

export const inventoryCounts = {
  list: endpoint({
    id: 'inventoryCounts.list',
    method: 'GET',
    path: '/api/v1/inventory-counts',
    access: readStock,
    query: pageQuery.extend({ status: inventoryCountStatus.optional() }),
    response: pageOf(inventoryCountSummary),
  }),
  get: endpoint({
    id: 'inventoryCounts.get',
    method: 'GET',
    path: '/api/v1/inventory-counts/:id',
    access: readStock,
    params: idParams,
    response: inventoryCountSummary,
  }),
  lines: endpoint({
    id: 'inventoryCounts.lines',
    method: 'GET',
    path: '/api/v1/inventory-counts/:id/lines',
    access: readStock,
    params: idParams,
    query: pageQuery.extend({ show: z.enum(['all', 'missing', 'different']).default('all') }),
    response: pageOf(inventoryCountLine),
  }),
  /** Opens a sheet. A full count takes every product with stock in the warehouse. */
  create: endpoint({
    id: 'inventoryCounts.create',
    method: 'POST',
    path: '/api/v1/inventory-counts',
    access: manageCounts,
    body: z.object({
      warehouseId: uuid,
      notes: z.string().trim().max(2000).nullable().optional(),
      /** Left out: a full count. */
      only: z
        .object({ familyId: uuid.optional(), productIds: z.array(uuid).max(2000).optional() })
        .optional(),
    }),
    response: inventoryCountSummary,
    status: 201,
    idempotent: true,
  }),
  /** Several people may type at once: each call touches only the lines it names. */
  saveLines: endpoint({
    id: 'inventoryCounts.saveLines',
    method: 'PUT',
    path: '/api/v1/inventory-counts/:id/lines',
    access: manageCounts,
    params: idParams,
    body: z.object({
      lines: z
        .array(
          z.object({
            productId: uuid,
            /** The lot counted. Left out: goods without a lot. */
            lotId: gated(uuid.optional(), byLot),
            /** A lot nobody expected here. */
            newLot: gated(newLot.optional(), byLot),
            /** Per packaging typed, added up by the server: 3 cartons and 5 pieces. Null clears. */
            counted: z
              .array(z.object({ packagingId: uuid, quantity: positiveDecimalString }))
              .min(1)
              .max(12)
              .nullable(),
            note: z.string().trim().max(500).nullable().optional(),
          }),
        )
        .min(1)
        .max(500),
    }),
    response: inventoryCountSummary,
  }),
  /**
   * Records the differences found. Each one was measured against the ledger at the moment its line
   * was counted, so sales made since then are not undone. In a full count every line must be counted.
   */
  validate: endpoint({
    id: 'inventoryCounts.validate',
    method: 'POST',
    path: '/api/v1/inventory-counts/:id/validate',
    access: { audience: 'tenant', permission: 'inventory.count.validate' },
    params: idParams,
    body: z.object({ version }),
    response: inventoryCountSummary,
    idempotent: true,
  }),
  discard: endpoint({
    id: 'inventoryCounts.discard',
    method: 'POST',
    path: '/api/v1/inventory-counts/:id/discard',
    access: manageCounts,
    params: idParams,
    body: z.object({ version }),
    response: inventoryCountSummary,
  }),
};

// Transfers ----------------------------------------------------------------------------

export const stockTransferStatus = z.enum([
  'DRAFT',
  'IN_TRANSIT',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'DISCARDED',
]);
export const stockTransfer = z.object({
  id: uuid,
  number: z.string().nullable(),
  status: stockTransferStatus,
  fromWarehouseId: uuid,
  toWarehouseId: uuid,
  transferDate: fiscalDate,
  notes: z.string().nullable(),
  shippedAt: instant.nullable(),
  shippedBy: z.string().nullable(),
  receivedAt: instant.nullable(),
  receivedBy: z.string().nullable(),
  lines: z.array(
    z.object({
      id: uuid,
      lineNo: z.int(),
      ...productRef,
      packagingId: uuid,
      packagingNameFr: z.string(),
      packagingNameAr: z.string().nullable(),
      baseQuantityPerPackaging: factorString,
      packagingQuantity: z.string(),
      /** In base units, like `receivedQuantity`. */
      quantity: z.string(),
      receivedQuantity: z.string(),
      discrepancyReason: z.string().nullable(),
      /** Chosen at shipping when nobody did. One line per lot from then on. */
      lot: gated(lotRef.nullable(), byLot),
    }),
  ),
  version,
});
export type StockTransfer = z.infer<typeof stockTransfer>;
const transferInput = z.object({
  fromWarehouseId: uuid,
  toWarehouseId: uuid,
  notes: z.string().trim().max(2000).nullable().optional(),
  lines: z
    .array(
      z.object({
        productId: uuid,
        packagingId: uuid,
        quantity: positiveDecimalString,
        lotId: gated(uuid.optional(), byLot),
      }),
    )
    .min(1)
    .max(500),
});
const manageTransfers = {
  audience: 'tenant',
  permission: 'inventory.transfer.manage',
  gate: multi,
} as const;

export const stockTransfers = {
  list: endpoint({
    id: 'stockTransfers.list',
    method: 'GET',
    path: '/api/v1/stock-transfers',
    access: { ...readStock, gate: multi },
    query: pageQuery.extend({
      status: stockTransferStatus.optional(),
      warehouseId: uuid.optional(),
    }),
    response: pageOf(stockTransfer.omit({ lines: true }).extend({ lineCount: z.int() })),
  }),
  get: endpoint({
    id: 'stockTransfers.get',
    method: 'GET',
    path: '/api/v1/stock-transfers/:id',
    access: { ...readStock, gate: multi },
    params: idParams,
    response: stockTransfer,
  }),
  create: endpoint({
    id: 'stockTransfers.create',
    method: 'POST',
    path: '/api/v1/stock-transfers',
    access: manageTransfers,
    body: transferInput,
    response: stockTransfer,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'stockTransfers.update',
    method: 'PUT',
    path: '/api/v1/stock-transfers/:id',
    access: manageTransfers,
    params: idParams,
    body: transferInput.extend({ version }),
    response: stockTransfer,
  }),
  discard: endpoint({
    id: 'stockTransfers.discard',
    method: 'POST',
    path: '/api/v1/stock-transfers/:id/discard',
    access: manageTransfers,
    params: idParams,
    body: z.object({ version }),
    response: stockTransfer,
  }),
  /** Takes the number and moves the goods out of the first warehouse, into transit. */
  ship: endpoint({
    id: 'stockTransfers.ship',
    method: 'POST',
    path: '/api/v1/stock-transfers/:id/ship',
    access: manageTransfers,
    params: idParams,
    body: z.object({ version }),
    response: stockTransfer,
    idempotent: true,
  }),
  /**
   * May be repeated until everything has arrived. `close` ends it: what is missing is then
   * written off as a loss, and each missing line needs a reason.
   */
  receive: endpoint({
    id: 'stockTransfers.receive',
    method: 'POST',
    path: '/api/v1/stock-transfers/:id/receive',
    access: manageTransfers,
    params: idParams,
    body: z.object({
      version,
      lines: z
        .array(
          z.object({
            lineId: uuid,
            /** In base units, for this delivery. */
            quantity: positiveDecimalString,
            discrepancyReason: z.string().trim().min(3).max(500).optional(),
          }),
        )
        .max(500),
      close: z.boolean().default(false),
    }),
    response: stockTransfer,
    idempotent: true,
  }),
};
