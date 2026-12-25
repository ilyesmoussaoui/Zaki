import { z } from 'zod';
import { endpoint } from './endpoint.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  pageOf,
  pageQuery,
  positiveDecimalString,
  reason,
  uuid,
} from './primitives.js';

/**
 * Lots and expiry dates. A lot belongs to one product of one company. Goods leave first expired,
 * first out, and may still be sold on the day they expire. Quantities are in base units.
 */
const gate = { module: 'batch_fefo' } as const;
const readLots = { audience: 'tenant', permission: 'inventory.stock.read', gate } as const;
const manageLots = { audience: 'tenant', permission: 'inventory.lot.manage', gate } as const;

export const lotNumber = z.string().trim().toUpperCase().min(1).max(80);
/** `BLOCKED`: held back for now. `RECALLED`: called back by its maker. Neither can be sold. */
export const lotStatus = z.enum(['AVAILABLE', 'BLOCKED', 'RECALLED']);
export type LotStatus = z.infer<typeof lotStatus>;
/** `D30`: expires within 30 days, and so on. Null: later than 90 days, or no date. */
export const expiryAlert = z.enum(['EXPIRED', 'D30', 'D60', 'D90']);
export type ExpiryAlert = z.infer<typeof expiryAlert>;

/** How a lot is named wherever it is only mentioned: a movement, a line, a slip. */
export const lotRef = z.object({
  lotId: uuid,
  lotNumber: z.string(),
  expiryDate: fiscalDate.nullable(),
});
export type LotRef = z.infer<typeof lotRef>;

export const lot = z.object({
  id: uuid,
  lotNumber: z.string(),
  productId: uuid,
  sku: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  unitCode: z.string(),
  supplierId: uuid.nullable(),
  supplierName: z.string().nullable(),
  productionDate: fiscalDate.nullable(),
  expiryDate: fiscalDate.nullable(),
  /** Below zero once expired. */
  daysLeft: z.int().nullable(),
  alert: expiryAlert.nullable(),
  status: lotStatus,
  /** Why it is blocked or recalled. */
  statusReason: z.string().nullable(),
  onHand: decimalString,
  /** At the current average cost. Null without `inventory.cost.read`. */
  value: decimalString.nullable(),
  warehouses: z.array(z.object({ warehouseId: uuid, onHand: decimalString })),
});
export type Lot = z.infer<typeof lot>;

const party = z.object({
  /** Null for stock entered by hand. */
  documentId: uuid.nullable(),
  documentType: z.string().nullable(),
  number: z.string().nullable(),
  date: fiscalDate,
  partnerId: uuid.nullable(),
  partnerName: z.string().nullable(),
  phone: z.string().nullable(),
  quantity: positiveDecimalString,
});

export const lots = {
  /** The lot that expires first comes first. */
  list: endpoint({
    id: 'lots.list',
    method: 'GET',
    path: '/api/v1/lots',
    access: readLots,
    /** `q` matches the lot number and the product. */
    query: pageQuery.extend({
      productId: uuid.optional(),
      warehouseId: uuid.optional(),
      status: lotStatus.optional(),
      /** Only this alert, or `any` of them. */
      alert: z.enum([...expiryAlert.options, 'any']).optional(),
      /** `stock`: only lots with goods left. */
      show: z.enum(['stock', 'all']).default('stock'),
    }),
    response: pageOf(lot),
  }),
  /** Goods to sell or remove soon: one figure per alert, in this order. */
  expiring: endpoint({
    id: 'lots.expiring',
    method: 'GET',
    path: '/api/v1/lots/expiring',
    access: readLots,
    query: z.strictObject({ warehouseId: uuid.optional() }),
    response: z.object({
      alerts: z.array(
        z.object({
          alert: expiryAlert,
          lots: z.int(),
          products: z.int(),
          /** Null without `inventory.cost.read`. */
          value: decimalString.nullable(),
        }),
      ),
    }),
  }),
  get: endpoint({
    id: 'lots.get',
    method: 'GET',
    path: '/api/v1/lots/:id',
    access: readLots,
    params: idParams,
    response: lot,
  }),
  /** For a recall: where the lot came from, and every client who holds some of it. */
  trace: endpoint({
    id: 'lots.trace',
    method: 'GET',
    path: '/api/v1/lots/:id/trace',
    access: readLots,
    params: idParams,
    response: z.object({
      lot,
      received: z.array(party),
      /** What each delivery left with the client, returns taken off. */
      delivered: z.array(party),
    }),
  }),
  /** Corrects dates typed wrongly. The old ones stay in the audit log. */
  update: endpoint({
    id: 'lots.update',
    method: 'PATCH',
    path: '/api/v1/lots/:id',
    access: manageLots,
    params: idParams,
    body: z.object({
      productionDate: fiscalDate.nullable().optional(),
      expiryDate: fiscalDate.nullable().optional(),
      reason,
    }),
    response: lot,
  }),
  setStatus: endpoint({
    id: 'lots.setStatus',
    method: 'POST',
    path: '/api/v1/lots/:id/status',
    access: manageLots,
    params: idParams,
    body: z.object({ status: lotStatus, reason }),
    response: lot,
  }),
};
