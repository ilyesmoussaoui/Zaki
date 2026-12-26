import { z } from 'zod';
import { slug } from './auth.js';
import { endpoint } from './endpoint.js';
import type { PermissionKey } from './permissions.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  noContent,
  pageOf,
  pageQuery,
  positiveDecimalString,
  uuid,
  version,
} from './primitives.js';
import { counter, ed25519PublicKey, envelope, quarantineReason, receipt, sha256 } from './sync.js';
import {
  TOUR_SECTIONS,
  tourSections,
  tourStatus,
  type TourSection,
  type TourSections,
} from './tour.js';

/** What the office calls: docs/spec/contracts.md, section 8. */
const office = <P extends PermissionKey>(permission: P) =>
  ({ audience: 'tenant', gate: { module: 'cash_van_dsd' }, permission }) as const;

const van = { audience: 'device', kinds: ['VAN_DEVICE'] } as const;

/** Typed by hand on a phone: no letter that looks like a digit. */
export const enrolmentCode = z
  .string()
  .transform((typed) => typed.toUpperCase().replace(/[^0-9A-Z]/g, ''))
  .pipe(z.string().regex(/^[2-9A-HJ-NP-Z]{10}$/));

const name = z.enum(TOUR_SECTIONS as [TourSection, ...TourSection[]]);

/** One part of the preparation, with the hash the device sends back next time. */
export type SectionUpdate = {
  readonly [K in TourSection]: {
    readonly name: K;
    readonly hash: string;
    readonly data: TourSections[K];
  };
}[TourSection];
const sectionUpdate = z.discriminatedUnion(
  'name',
  TOUR_SECTIONS.map((key) =>
    z.object({ name: z.literal(key), hash: sha256, data: tourSections.shape[key] }),
  ) as never,
) as unknown as z.ZodType<SectionUpdate>;

/** What a van's phone calls. */
export const vanSync = {
  /**
   * The phone makes its own key and sends the public half with the code the office gave the
   * driver. The code works once.
   */
  enrol: endpoint({
    id: 'vanSync.enrol',
    method: 'POST',
    path: '/sync/v1/enrol',
    access: { audience: 'public' },
    body: z.strictObject({
      tenant: slug,
      code: enrolmentCode,
      publicKey: ed25519PublicKey,
      appVersion: z.string().max(40),
    }),
    response: z.object({
      tenantId: uuid,
      nodeId: uuid,
      code: z.string(),
      companyName: z.string(),
      serverTime: instant,
    }),
  }),
  /** Only the parts whose hash differs from the one the phone names. */
  tour: endpoint({
    id: 'vanSync.tour',
    method: 'POST',
    path: '/sync/v1/tour',
    access: { ...van, gate: { module: 'cash_van_dsd' }, allowedUntil: 'READ_ONLY' },
    body: z.strictObject({ known: z.partialRecord(name, sha256) }),
    response: z.object({ sections: z.array(sectionUpdate), serverTime: instant }),
  }),
  /** Accepted whatever the account's state: the goods have left the truck. */
  envelopes: endpoint({
    id: 'vanSync.envelopes',
    method: 'POST',
    path: '/sync/v1/envelopes',
    access: { ...van, allowedUntil: 'ARCHIVED', allowQuarantined: true },
    body: z.strictObject({ envelopes: z.array(envelope).min(1).max(50) }),
    response: receipt,
  }),
};

const named = z.object({ id: uuid, code: z.string(), name: z.string() });
const person = z.object({ id: uuid, fullName: z.string() });
const text = (max: number) => z.string().trim().min(1).max(max);
/** `null` clears a field, a missing key leaves it. */
const optionalText = (max: number) => text(max).nullish();

export const deviceStatus = z.enum(['PENDING', 'ACTIVE', 'QUARANTINED', 'RETIRED']);
export const vanDevice = z.object({
  id: uuid,
  code: z.string(),
  status: deviceStatus,
  appVersion: z.string().nullable(),
  lastSyncAt: instant.nullable(),
  /** Why its stream was stopped. */
  quarantine: z.object({ nodeSeq: counter, reason: quarantineReason }).nullable(),
});
export type VanDevice = z.infer<typeof vanDevice>;

export const vehicle = z.object({
  id: uuid,
  plate: z.string(),
  label: z.string().nullable(),
  capacityKg: decimalString.nullable(),
  warehouse: named,
  cashbox: named,
  defaultDriver: person.nullable(),
  device: vanDevice.nullable(),
  /** The tour that still holds goods or cash. */
  currentTour: z.object({ id: uuid, number: z.string(), status: tourStatus }).nullable(),
  isArchived: z.boolean(),
  version,
});
export type Vehicle = z.infer<typeof vehicle>;

export const vehicles = {
  list: endpoint({
    id: 'vehicles.list',
    method: 'GET',
    path: '/api/v1/vehicles',
    access: { ...office('van.vehicle.read'), allowedUntil: 'READ_ONLY' },
    response: z.object({ items: z.array(vehicle) }),
  }),
  /** Creates the van's own warehouse and cashbox with it. Counts against `max_cash_vans`. */
  create: endpoint({
    id: 'vehicles.create',
    method: 'POST',
    path: '/api/v1/vehicles',
    access: office('van.vehicle.manage'),
    body: z.strictObject({
      plate: text(30),
      label: optionalText(120),
      capacityKg: positiveDecimalString.nullish(),
      defaultDriverId: uuid.nullish(),
    }),
    response: vehicle,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'vehicles.update',
    method: 'PATCH',
    path: '/api/v1/vehicles/:id',
    access: office('van.vehicle.manage'),
    params: idParams,
    body: z.strictObject({
      version,
      plate: text(30).optional(),
      label: optionalText(120),
      capacityKg: positiveDecimalString.nullish(),
      defaultDriverId: uuid.nullish(),
    }),
    response: vehicle,
  }),
  /** Refused while it holds goods, cash, an open tour or a phone. */
  archive: endpoint({
    id: 'vehicles.archive',
    method: 'POST',
    path: '/api/v1/vehicles/:id/archive',
    access: office('van.vehicle.manage'),
    params: idParams,
    body: z.strictObject({ version }),
    response: vehicle,
  }),
  /**
   * A new code for the phone of this van, shown once. Codes given earlier stop working. A van
   * whose phone is in use needs `withdrawDevice` first.
   */
  invite: endpoint({
    id: 'vehicles.invite',
    method: 'POST',
    path: '/api/v1/vehicles/:id/invitation',
    access: office('van.device.manage'),
    params: idParams,
    response: z.object({ code: z.string(), expiresAt: instant, device: vanDevice }),
  }),
  /**
   * A lost, broken or replaced phone. It can never send again, so what it had not sent yet is
   * gone: `acceptsLoss` says that the user knows it.
   */
  withdrawDevice: endpoint({
    id: 'vehicles.withdrawDevice',
    method: 'POST',
    path: '/api/v1/vehicles/:id/device/withdraw',
    access: office('van.device.manage'),
    params: idParams,
    body: z.strictObject({ reason: z.string().trim().min(5).max(500), acceptsLoss: z.boolean() }),
    response: vehicle,
  }),
  /** Lets a stopped phone try again, once the cause has been looked at. */
  retryDevice: endpoint({
    id: 'vehicles.retryDevice',
    method: 'POST',
    path: '/api/v1/vehicles/:id/device/retry',
    access: office('van.device.manage'),
    params: idParams,
    body: z.strictObject({ reason: z.string().trim().min(5).max(500) }),
    response: vehicle,
  }),
};

/** Sales reps who may drive a tour. A driver needs a user account, which signs what they record. */
export const vanDrivers = {
  list: endpoint({
    id: 'vanDrivers.list',
    method: 'GET',
    path: '/api/v1/van-drivers',
    access: { ...office('van.tour.read'), allowedUntil: 'READ_ONLY' },
    response: z.object({
      items: z.array(
        person.extend({
          code: z.string(),
          idCardNumber: z.string().nullable(),
          hasUser: z.boolean(),
        }),
      ),
    }),
  }),
};

/** 1 is Monday. */
const weekdays = z
  .array(z.int().min(1).max(7))
  .max(7)
  .refine((days) => new Set(days).size === days.length, 'repeated');
const stops = z
  .array(uuid)
  .max(300)
  .refine((ids) => new Set(ids).size === ids.length, 'repeated');

export const deliveryRoute = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  weekdays,
  stopCount: z.int(),
  isArchived: z.boolean(),
  version,
});
export const deliveryRouteDetail = deliveryRoute.extend({
  /** In the order they are visited. */
  stops: z.array(
    z.object({
      clientId: uuid,
      code: z.string(),
      name: z.string(),
      nameAr: z.string().nullable(),
      address: z.string().nullable(),
    }),
  ),
});
export type DeliveryRoute = z.infer<typeof deliveryRoute>;
export type DeliveryRouteDetail = z.infer<typeof deliveryRouteDetail>;

export const deliveryRoutes = {
  list: endpoint({
    id: 'deliveryRoutes.list',
    method: 'GET',
    path: '/api/v1/delivery-routes',
    access: { ...office('van.tour.read'), allowedUntil: 'READ_ONLY' },
    response: z.object({ items: z.array(deliveryRoute) }),
  }),
  get: endpoint({
    id: 'deliveryRoutes.get',
    method: 'GET',
    path: '/api/v1/delivery-routes/:id',
    access: { ...office('van.tour.read'), allowedUntil: 'READ_ONLY' },
    params: idParams,
    response: deliveryRouteDetail,
  }),
  create: endpoint({
    id: 'deliveryRoutes.create',
    method: 'POST',
    path: '/api/v1/delivery-routes',
    access: office('van.route.manage'),
    body: z.strictObject({ code: text(20), name: text(160), weekdays, stops }),
    response: deliveryRouteDetail,
    status: 201,
    idempotent: true,
  }),
  /** `stops` replaces the whole list. */
  update: endpoint({
    id: 'deliveryRoutes.update',
    method: 'PATCH',
    path: '/api/v1/delivery-routes/:id',
    access: office('van.route.manage'),
    params: idParams,
    body: z.strictObject({
      version,
      name: text(160).optional(),
      weekdays: weekdays.optional(),
      stops: stops.optional(),
      isArchived: z.boolean().optional(),
    }),
    response: deliveryRouteDetail,
  }),
};

export const tourSummary = z.object({
  id: uuid,
  number: z.string(),
  status: tourStatus,
  tourDate: fiscalDate,
  vehicle: z.object({ id: uuid, plate: z.string(), label: z.string().nullable() }),
  driver: person,
  route: z.object({ id: uuid, name: z.string() }).nullable(),
  visitsDone: z.int(),
  visitsPlanned: z.int(),
  /** Sales that reached the office, TTC. */
  soldTtc: decimalString,
  collected: decimalString,
  openAnomalies: z.int(),
  version,
});
export type TourSummary = z.infer<typeof tourSummary>;

const stockRow = z.object({
  productId: uuid,
  sku: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  lotId: uuid.nullable(),
  lotNumber: z.string().nullable(),
  /** Base units, like the rest of the row. */
  unit: z.string(),
  loaded: decimalString,
  sold: decimalString,
  free: decimalString,
  /** Given back by clients, damaged goods included. */
  returned: decimalString,
  expected: decimalString,
  counted: decimalString,
  difference: decimalString,
});
export const reconciliation = z.object({
  id: uuid,
  status: z.enum(['DRAFT', 'VALIDATED']),
  cash: z.object({ expected: decimalString, counted: decimalString, difference: decimalString }),
  checks: z.object({ expected: decimalString, counted: decimalString }),
  /** At cost. Left out for a user who may not see costs. */
  stockDifferenceValue: decimalString.optional(),
  chargedToDriver: decimalString,
  comment: z.string().nullable(),
  lines: z.array(stockRow),
  validatedAt: instant.nullable(),
});
export type Reconciliation = z.infer<typeof reconciliation>;

export const tourDetail = tourSummary.extend({
  device: vanDevice.nullable(),
  openingCash: decimalString,
  odometer: z.object({ start: z.int().nullable(), end: z.int().nullable() }),
  startedAt: instant.nullable(),
  returnedAt: instant.nullable(),
  loading: z
    .object({
      transferId: uuid,
      number: z.string(),
      from: named,
      lines: z.array(
        z.object({
          productId: uuid,
          sku: z.string(),
          nameFr: z.string(),
          nameAr: z.string().nullable(),
          packagingId: uuid,
          packaging: z.string(),
          packagingAr: z.string().nullable(),
          packagingQuantity: decimalString,
          quantity: decimalString,
          /** Confirmed by the driver. Null until the tour starts. */
          received: decimalString.nullable(),
          lotId: uuid.nullable(),
          lotNumber: z.string().nullable(),
        }),
      ),
    })
    .nullable(),
  visits: z.array(
    z.object({
      id: uuid,
      client: z.object({ id: uuid, code: z.string(), name: z.string() }),
      position: z.int(),
      outcome: z.enum(['PENDING', 'SALE', 'COLLECTION_ONLY', 'NO_SALE', 'CLOSED_SHOP', 'SKIPPED']),
      reason: z.string().nullable(),
      arrivedAt: instant.nullable(),
      leftAt: instant.nullable(),
      gps: z
        .object({ latitude: z.string(), longitude: z.string(), accuracyM: z.int().nullable() })
        .nullable(),
    }),
  ),
  reconciliation: reconciliation.nullable(),
});
export type TourDetail = z.infer<typeof tourDetail>;

/** Whether the vans may sell, and which clients of a sector they may not sell to. */
export const vanReadiness = z.object({
  /** Null: without the BL authorisation or direct invoicing, no sale is possible at all. */
  document: z.enum(['BL', 'FACTURE']).nullable(),
  /** Clients that the phone will refuse, whatever they ask for. Empty without a sector. */
  refused: z.array(
    z.object({
      clientId: uuid,
      name: z.string(),
      nameAr: z.string().nullable(),
      reason: z.enum(['BLOCKED', 'TVA_EXEMPT', 'NOT_REGULAR', 'IDENTITY_INCOMPLETE']),
    }),
  ),
});
export type VanReadiness = z.infer<typeof vanReadiness>;

export const vanTours = {
  /** Asked by the office before a tour is planned or loaded. The phone finds out too late. */
  readiness: endpoint({
    id: 'vanTours.readiness',
    method: 'GET',
    path: '/api/v1/van-tours/readiness',
    access: { ...office('van.tour.read'), allowedUntil: 'READ_ONLY' },
    query: z.strictObject({ routeId: uuid.optional() }),
    response: vanReadiness,
  }),
  list: endpoint({
    id: 'vanTours.list',
    method: 'GET',
    path: '/api/v1/van-tours',
    access: { ...office('van.tour.read'), allowedUntil: 'READ_ONLY' },
    query: pageQuery.omit({ q: true }).extend({
      status: tourStatus.optional(),
      vehicleId: uuid.optional(),
      driverId: uuid.optional(),
      from: fiscalDate.optional(),
      to: fiscalDate.optional(),
    }),
    response: pageOf(tourSummary),
  }),
  get: endpoint({
    id: 'vanTours.get',
    method: 'GET',
    path: '/api/v1/van-tours/:id',
    access: { ...office('van.tour.read'), allowedUntil: 'READ_ONLY' },
    params: idParams,
    response: tourDetail,
  }),
  create: endpoint({
    id: 'vanTours.create',
    method: 'POST',
    path: '/api/v1/van-tours',
    access: office('van.tour.manage'),
    body: z.strictObject({
      vehicleId: uuid,
      driverId: uuid,
      routeId: uuid.nullish(),
      tourDate: fiscalDate,
    }),
    response: tourDetail,
    status: 201,
    idempotent: true,
  }),
  /** Only while it is planned. */
  update: endpoint({
    id: 'vanTours.update',
    method: 'PATCH',
    path: '/api/v1/van-tours/:id',
    access: office('van.tour.manage'),
    params: idParams,
    body: z.strictObject({
      version,
      driverId: uuid.optional(),
      routeId: uuid.nullish(),
      tourDate: fiscalDate.optional(),
    }),
    response: tourDetail,
  }),
  /** Bon de chargement: the goods and the cash float leave the depot. */
  load: endpoint({
    id: 'vanTours.load',
    method: 'POST',
    path: '/api/v1/van-tours/:id/load',
    access: office('van.tour.load'),
    params: idParams,
    body: z.strictObject({
      version,
      fromWarehouseId: uuid,
      lines: z
        .array(
          z.strictObject({
            productId: uuid,
            packagingId: uuid,
            lotId: uuid.nullish(),
            quantity: positiveDecimalString,
          }),
        )
        .min(1)
        .max(500),
      float: z.strictObject({ fromCashboxId: uuid, amount: positiveDecimalString }).nullish(),
    }),
    response: tourDetail,
    idempotent: true,
  }),
  /** The goods and the float of a loaded tour go back where they came from. */
  cancel: endpoint({
    id: 'vanTours.cancel',
    method: 'POST',
    path: '/api/v1/van-tours/:id/cancel',
    access: office('van.tour.manage'),
    params: idParams,
    body: z.strictObject({
      version,
      /** Where the float goes back to. Required when there was one. */
      toCashboxId: uuid.nullish(),
    }),
    response: tourDetail,
    idempotent: true,
  }),
  /**
   * Bon de retour and end-of-day check. Goods and cash go back to the depot and the van is
   * empty. `counted` replaces the driver's own count: it is required when the phone was lost.
   */
  reconcile: endpoint({
    id: 'vanTours.reconcile',
    method: 'POST',
    path: '/api/v1/van-tours/:id/reconcile',
    access: { ...office('van.tour.reconcile'), allowedUntil: 'READ_ONLY' },
    params: idParams,
    body: z.strictObject({
      version,
      toWarehouseId: uuid,
      toCashboxId: uuid,
      counted: z
        .strictObject({
          lines: z
            .array(
              z.strictObject({
                productId: uuid,
                lotId: uuid.nullish(),
                quantity: positiveDecimalString,
              }),
            )
            .max(1000),
          cash: positiveDecimalString,
          checks: positiveDecimalString,
        })
        .optional(),
      chargedToDriver: positiveDecimalString.optional(),
      comment: z.string().trim().max(500).optional(),
    }),
    response: tourDetail,
    idempotent: true,
  }),
};

/** What a van recorded and the office would not have allowed. The record stands. */
export const vanAnomaly = z.object({
  id: uuid,
  kind: z.enum([
    'CREDIT_LIMIT_EXCEEDED',
    'NEGATIVE_STOCK',
    'PRICE_BELOW_MINIMUM',
    'UNKNOWN_PARTNER',
    'CLOSED_PERIOD',
    'CLOCK_SKEW',
    'OTHER',
  ]),
  /** Precise cause: `BALANCE_DIFFERS`, `van_stock_negative`… */
  code: z.string(),
  status: z.enum(['OPEN', 'ACCEPTED', 'CORRECTED']),
  tour: z.object({ id: uuid, number: z.string() }).nullable(),
  entity: z.object({ type: z.string(), id: uuid, label: z.string().nullable() }),
  /** Figures and ids of the cause. `sku` and `client` name what the ids point at. */
  details: z.record(z.string(), z.string().nullable()),
  createdAt: instant,
  resolution: z.string().nullable(),
  resolvedAt: instant.nullable(),
});
export type VanAnomaly = z.infer<typeof vanAnomaly>;

export const vanAnomalies = {
  list: endpoint({
    id: 'vanAnomalies.list',
    method: 'GET',
    path: '/api/v1/van-anomalies',
    access: { ...office('van.anomaly.read'), allowedUntil: 'READ_ONLY' },
    query: pageQuery
      .omit({ q: true })
      .extend({ status: vanAnomaly.shape.status.optional(), tourId: uuid.optional() }),
    response: pageOf(vanAnomaly),
  }),
  resolve: endpoint({
    id: 'vanAnomalies.resolve',
    method: 'POST',
    path: '/api/v1/van-anomalies/:id/resolve',
    access: { ...office('van.anomaly.resolve'), allowedUntil: 'READ_ONLY' },
    params: idParams,
    body: z.strictObject({
      status: z.enum(['ACCEPTED', 'CORRECTED']),
      resolution: z.string().trim().min(5).max(500),
    }),
    response: noContent,
    status: 204,
  }),
};
