import { api } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { add, isPositive, isZero, multiply, round, subtract, sum } from '../src/decimal.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import { CLIENTS, day, DEPOT_A, DEPOT_B, PRODUCTS, TODAY, type SampleProduct } from './world.js';

type Party = { date: string; number: string; quantity: string };
interface SampleLot {
  id: string;
  lotNumber: string;
  product: SampleProduct;
  supplierName: string;
  productionDate: string | null;
  expiryDate: string | null;
  status: api.LotStatus;
  statusReason: string | null;
  warehouses: { warehouseId: string; onHand: string }[];
  received: Party[];
  /** With the place of the client in the list. */
  delivered: (Party & { client: number })[];
}
const YEAR = TODAY.slice(0, 4);
const LOTS: SampleLot[] = [];

/** Days until each lot expires, and what is left of it in each depot. The last takes the rest. */
const SEED: readonly [string, string, readonly (readonly [string, number, number, number])[]][] = [
  [
    'CAF-0250',
    'EURL Torréfaction Kaci',
    [
      ['C2604', 21, 192, 0],
      ['C2608', 118, 1440, 480],
      ['C2611', 262, 0, 0],
    ],
  ],
  [
    'TOM-0400',
    'SPA Conserverie du Tell',
    [
      ['T2512', -9, 72, 24],
      ['T2606', 74, 2400, 0],
      ['T2609', 412, 0, 0],
    ],
  ],
  [
    'TOM-0800',
    'SPA Conserverie du Tell',
    [
      ['T2607', 88, 396, 60],
      ['T2610', 430, 0, 0],
    ],
  ],
  ['TOP-0500', 'SPA Conserverie du Tell', [['P2608', 233, 0, 0]]],
  [
    'JUS-1000',
    'SARL Boissons Ighil',
    [
      ['J2606', 13, 540, 120],
      ['J2609', 52, 1800, 600],
      ['J2612', 171, 0, 0],
    ],
  ],
  ['COU-1000', 'SPA Conserverie du Tell', [['K2610', 305, 0, 0]]],
  [
    'GAU-0090',
    'SPA Conserverie du Tell',
    [
      ['G2608', 41, 960, 240],
      ['G2612', 190, 0, 0],
    ],
  ],
  ['EAU-1500', 'SARL Boissons Ighil', [['E2612', 340, 0, 0]]],
];
for (const [sku, supplierName, batches] of SEED) {
  const product = found(PRODUCTS.find((item) => item.sku === sku));
  const left = new Map(
    [DEPOT_A, DEPOT_B].map(({ id }) => [
      id,
      product.stock.find((item) => item.warehouseId === id)?.onHand ?? '0',
    ]),
  );
  batches.forEach(([lotNumber, days, inA, inB], seat) => {
    const isLast = seat === batches.length - 1;
    const warehouses = [[DEPOT_A.id, inA] as const, [DEPOT_B.id, inB] as const].flatMap(
      ([warehouseId, some]) => {
        const rest = left.get(warehouseId) ?? '0';
        const onHand = isLast ? rest : String(some);
        left.set(warehouseId, subtract(rest, onHand));
        return isZero(onHand) ? [] : [{ warehouseId, onHand }];
      },
    );
    const made = days - (product.shelfLifeDays ?? 365);
    LOTS.push({
      id: uuid(),
      lotNumber,
      product,
      supplierName,
      productionDate: day(made),
      expiryDate: day(days),
      status: lotNumber === 'G2608' ? 'BLOCKED' : 'AVAILABLE',
      statusReason: lotNumber === 'G2608' ? 'Emballages mouillés, à contrôler' : null,
      warehouses,
      received: [
        {
          date: day(Math.min(made + 20, -4)),
          number: `BR-${YEAR}-000${String(212 - LOTS.length * 3)}`,
          quantity: '4800',
        },
      ],
      delivered: [
        { client: 0, date: day(-18), number: `BL-${YEAR}-003214`, quantity: '480' },
        { client: 2, date: day(-11), number: `BL-${YEAR}-003288`, quantity: '240' },
        { client: 4, date: day(-6), number: `FA-${YEAR}-000401`, quantity: '720' },
      ],
    });
  });
}

const daysTo = (date: string) => Math.round((Date.parse(date) - Date.parse(TODAY)) / 86_400_000);
const alertOf = (days: number): api.ExpiryAlert | null =>
  days < 0 ? 'EXPIRED' : days <= 30 ? 'D30' : days <= 60 ? 'D60' : days <= 90 ? 'D90' : null;
const present = (lot: SampleLot): api.Lot => {
  const { product } = lot;
  const onHand = sum(lot.warehouses.map((item) => item.onHand));
  const daysLeft = lot.expiryDate === null ? null : daysTo(lot.expiryDate);
  return {
    id: lot.id,
    lotNumber: lot.lotNumber,
    productId: product.id,
    sku: product.sku,
    nameFr: product.nameFr,
    nameAr: product.nameAr,
    unitCode: product.unit.code,
    supplierId: null,
    supplierName: lot.supplierName,
    productionDate: lot.productionDate,
    expiryDate: lot.expiryDate,
    daysLeft,
    alert: daysLeft === null ? null : alertOf(daysLeft),
    status: lot.status,
    statusReason: lot.statusReason,
    onHand,
    value: round(multiply(onHand, product.pmp), 2),
    warehouses: lot.warehouses.filter((item) => !isZero(item.onHand)),
  };
};
const lotOf = (id: string) => found(LOTS.find((item) => item.id === id));
const ALERTS = ['EXPIRED', 'D30', 'D60', 'D90'] as const;
const inDepot = (lot: api.Lot, warehouseId: string | undefined) =>
  warehouseId
    ? (lot.warehouses.find((item) => item.warehouseId === warehouseId)?.onHand ?? '0')
    : lot.onHand;

const refOf = ({ id, lotNumber, expiryDate }: SampleLot): api.LotRef => ({
  lotId: id,
  lotNumber,
  expiryDate,
});
/** What a depot holds of each lot of a product, first expired first. */
export const lotsIn = (product: SampleProduct, warehouseId: string) =>
  LOTS.filter((lot) => lot.product === product)
    .toSorted((a, b) => (a.expiryDate ?? '9').localeCompare(b.expiryDate ?? '9'))
    .flatMap((lot) => {
      const onHand = lot.warehouses.find((item) => item.warehouseId === warehouseId)?.onHand;
      return onHand && !isZero(onHand) ? [{ lot: refOf(lot), onHand }] : [];
    });
type NewLot = { lotNumber: string; expiryDate?: string | null | undefined };
/** The lot a line names: one that is known, or a new number. */
export function lotNamed(
  product: SampleProduct,
  { lotId, newLot }: { lotId?: string | undefined; newLot?: NewLot | undefined },
): api.LotRef | null {
  if (lotId) return refOf(lotOf(lotId));
  if (!newLot) return null;
  const known = LOTS.find((lot) => lot.product === product && lot.lotNumber === newLot.lotNumber);
  if (known) return refOf(known);
  const created: SampleLot = {
    id: uuid(),
    lotNumber: newLot.lotNumber.toUpperCase(),
    product,
    supplierName: '',
    productionDate: null,
    expiryDate: newLot.expiryDate ?? null,
    status: 'AVAILABLE',
    statusReason: null,
    warehouses: [],
    received: [],
    delivered: [],
  };
  LOTS.push(created);
  return refOf(created);
}
export function shiftLot(lotId: string, warehouseId: string, quantity: string) {
  const lot = lotOf(lotId);
  const hold = lot.warehouses.find((item) => item.warehouseId === warehouseId);
  if (hold) hold.onHand = add(hold.onHand, quantity);
  else lot.warehouses.push({ warehouseId, onHand: quantity });
}

/** What a validated purchase does to the lot named on one of its lines. */
export function moveLot(
  product: SampleProduct,
  line: api.PurchaseLine,
  { warehouseId, supplierName, quantity, number }: Record<string, string> & { quantity: string },
) {
  if (!line.lotNumber) return;
  let lot = LOTS.find((item) => item.product === product && item.lotNumber === line.lotNumber);
  if (!lot) {
    lot = {
      id: uuid(),
      lotNumber: line.lotNumber,
      product,
      supplierName: supplierName ?? '',
      productionDate: line.productionDate ?? null,
      expiryDate: line.expiryDate ?? null,
      status: 'AVAILABLE',
      statusReason: null,
      warehouses: [],
      received: [],
      delivered: [],
    };
    LOTS.push(lot);
  }
  const hold = lot.warehouses.find((item) => item.warehouseId === warehouseId);
  if (hold) hold.onHand = add(hold.onHand, quantity);
  else lot.warehouses.push({ warehouseId: warehouseId ?? '', onHand: quantity });
  if (isPositive(quantity)) lot.received.push({ date: TODAY, number: number ?? '', quantity });
}

export const lots: MockArea = () => [
  route(api.lots.list, ({ query }) =>
    page(
      LOTS.map(present)
        .filter(
          (lot) =>
            matches(query.q, lot.lotNumber, lot.sku, lot.nameFr, lot.nameAr) &&
            (!query.productId || lot.productId === query.productId) &&
            (!query.status || lot.status === query.status) &&
            (!query.alert ||
              (query.alert === 'any' ? lot.alert !== null : lot.alert === query.alert)) &&
            (query.show === 'all' || !isZero(inDepot(lot, query.warehouseId))),
        )
        .toSorted((a, b) => (a.expiryDate ?? '9').localeCompare(b.expiryDate ?? '9')),
    ),
  ),
  route(api.lots.expiring, ({ query }) => {
    const all = LOTS.map(present).filter((lot) => !isZero(inDepot(lot, query.warehouseId)));
    return {
      alerts: ALERTS.map((alert) => {
        const mine = all.filter((lot) => lot.alert === alert);
        return {
          alert,
          lots: mine.length,
          products: new Set(mine.map(({ productId }) => productId)).size,
          value: sum(
            mine.map((lot) => {
              const { pmp } = found(PRODUCTS.find(({ id }) => id === lot.productId));
              return round(multiply(inDepot(lot, query.warehouseId), pmp), 2);
            }),
          ),
        };
      }),
    };
  }),
  route(api.lots.get, ({ params }) => present(lotOf(params.id))),
  route(api.lots.trace, ({ params }) => {
    const lot = lotOf(params.id);
    return {
      lot: present(lot),
      received: lot.received.map((item) => ({
        ...item,
        documentId: uuid(),
        documentType: 'BON_RECEPTION',
        partnerId: uuid(),
        partnerName: lot.supplierName,
        phone: '021 00 00 00',
      })),
      delivered: lot.delivered.map(({ client, ...item }) => {
        const partner = found(CLIENTS[client]);
        return {
          ...item,
          documentId: uuid(),
          documentType: item.number.startsWith('FA') ? 'FACTURE' : 'BL',
          partnerId: partner.id,
          partnerName: partner.legalName,
          phone: partner.phone,
        };
      }),
    };
  }),
  route(api.lots.update, ({ params, body }) => {
    const lot = lotOf(params.id);
    const made = body.productionDate === undefined ? lot.productionDate : body.productionDate;
    const ends = body.expiryDate === undefined ? lot.expiryDate : body.expiryDate;
    if (made && ends && ends < made) {
      throw new MockProblem('request.invalid');
    }
    Object.assign(lot, { productionDate: made, expiryDate: ends });
    return present(lot);
  }),
  route(api.lots.setStatus, ({ params, body }) => {
    const lot = lotOf(params.id);
    lot.status = body.status;
    lot.statusReason = body.status === 'AVAILABLE' ? null : body.reason;
    return present(lot);
  }),
];
