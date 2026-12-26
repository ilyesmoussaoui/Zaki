import {
  api,
  type DeliveryRouteDetail,
  type TourDetail,
  type VanAnomaly,
  type Vehicle,
} from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { add, compare, multiply, subtract, sum } from '../src/decimal.js';
import { packOf, productOf } from './catalog.js';
import { vansMaySell } from './company.js';
import { found, nothing, page, uuid, type MockArea } from './kit.js';
import { at, CLIENTS, day, DEPOT_A, PRODUCTS, TODAY, WAREHOUSES } from './world.js';

/** Three vans of the sample company, one at each moment of its day. */

type Loading = NonNullable<TourDetail['loading']>;
type Visit = TourDetail['visits'][number];
type Check = NonNullable<TourDetail['reconciliation']>;

const driver = (code: string, fullName: string, hasUser = true) => ({
  id: uuid(),
  fullName,
  code,
  idCardNumber: null,
  hasUser,
});
const HOCINE = driver('V01', 'Hocine Daoud');
const RACHID = driver('V02', 'Rachid Meziane');
const MOURAD = driver('V03', 'Mourad Belaïd');
const DRIVERS = [HOCINE, RACHID, MOURAD, driver('V04', 'Farid Kaci', false)];
const personOf = ({ id, fullName }: { id: string; fullName: string }) => ({ id, fullName });

const van = (
  no: number,
  plate: string,
  label: string,
  capacityKg: string,
  regular: typeof HOCINE,
  device: Partial<NonNullable<Vehicle['device']>> | null = {},
): Vehicle => ({
  id: uuid(),
  plate,
  label,
  capacityKg,
  warehouse: { id: uuid(), code: `CAM${no}`, name: `Camion ${plate}` },
  cashbox: { id: uuid(), code: `CAM${no}`, name: `Caisse ${plate}` },
  defaultDriver: personOf(regular),
  device: device && {
    id: uuid(),
    code: `T${no}`,
    status: 'ACTIVE',
    appVersion: '1.0.0',
    lastSyncAt: at(0, '13:42'),
    quarantine: null,
    ...device,
  },
  currentTour: null,
  isArchived: false,
  version: 1,
});
const MASTER = van(1, '01234-124-16', 'Master blanc', '1400', HOCINE);
const HILUX = van(2, '05871-119-09', 'Hilux', '900', RACHID, { lastSyncAt: at(0, '15:58') });
const JUMPER = van(3, '00462-122-16', 'Jumper frigorifique', '1200', MOURAD, {
  lastSyncAt: at(-1, '17:31'),
});
const PARTNER = van(4, '03390-123-35', 'Partner', '600', HOCINE, null);
const VEHICLES = [MASTER, HILUX, JUMPER, PARTNER];

const sector = (
  code: string,
  name: string,
  weekdays: number[],
  clients: readonly number[],
): DeliveryRouteDetail => {
  const stops = clients.flatMap((index) => {
    const client = CLIENTS[index];
    return client
      ? [
          {
            clientId: client.id,
            code: client.code,
            name: client.legalName,
            nameAr: client.legalNameAr,
            address: client.address,
          },
        ]
      : [];
  });
  return {
    ...{ id: uuid(), code, name, weekdays, stops, stopCount: stops.length },
    ...{ isArchived: false, version: 1 },
  };
};
const MITIDJA = sector('MIT', 'Mitidja', [7, 1, 2, 3, 4], [0, 1, 4, 6]);
const EAST = sector('EST', 'Alger Est', [7, 1, 2, 3, 4, 6], [2, 6, 5, 4, 0, 1]);
const COAST = sector('COT', 'Corniche', [7, 2, 4], [3, 6, 2]);
const ROUTES = [MITIDJA, EAST, COAST];

const slip = (no: number, picks: readonly [number, string][], checked: boolean): Loading => ({
  transferId: uuid(),
  number: `BT-${TODAY.slice(0, 4)}-${String(no).padStart(6, '0')}`,
  from: { id: DEPOT_A.id, code: DEPOT_A.code, name: DEPOT_A.name },
  lines: picks.flatMap(([index, packs]) => {
    const product = PRODUCTS[index];
    if (!product) return [];
    return [slipLine(product.id, packOf(product).id, packs, checked)];
  }),
});
function slipLine(productId: string, packagingId: string, packs: string, checked: boolean) {
  const product = productOf(productId);
  const pack = packOf(product, packagingId);
  const quantity = multiply(packs, pack.baseQuantity);
  return {
    productId,
    sku: product.sku,
    nameFr: product.nameFr,
    nameAr: product.nameAr,
    packagingId,
    packaging: pack.nameFr,
    packagingAr: pack.nameAr,
    packagingQuantity: packs,
    quantity,
    received: checked ? quantity : null,
    lotId: null,
    lotNumber: null,
  };
}

const PLACES = ['36.5812', '36.7213', '36.7509', '36.6890', '36.4744', '36.7061'];
const visitsOf = (
  { stops }: DeliveryRouteDetail,
  outcomes: readonly (Visit['outcome'] | [Visit['outcome'], string])[],
  from = 8,
): Visit[] =>
  stops.map((stop, index) => {
    const given = outcomes[index] ?? 'PENDING';
    const [outcome, reason] = typeof given === 'string' ? [given, null] : given;
    const hour = String(from + index).padStart(2, '0');
    const isDone = outcome !== 'PENDING' && outcome !== 'SKIPPED';
    return {
      id: uuid(),
      client: { id: stop.clientId, code: stop.code, name: stop.name },
      position: index + 1,
      outcome,
      reason,
      arrivedAt: isDone ? at(0, `${hour}:${String(12 + index * 7)}`) : null,
      leftAt: isDone ? at(0, `${hour}:${String(29 + index * 5)}`) : null,
      gps: isDone
        ? { latitude: PLACES[index] ?? '36.7', longitude: `3.${1200 + index * 391}`, accuracyM: 8 }
        : null,
    };
  });

let tourNo = 213;
const newTour = (
  vehicle: Vehicle,
  who: { id: string; fullName: string },
  sectorOf: DeliveryRouteDetail | null,
  extra: Partial<TourDetail> = {},
): TourDetail => {
  const visits = extra.visits ?? (sectorOf ? visitsOf(sectorOf, []) : []);
  return {
    id: uuid(),
    number: `TR-${TODAY.slice(0, 4)}-${String(++tourNo).padStart(6, '0')}`,
    status: 'PLANNED',
    tourDate: TODAY,
    vehicle: { id: vehicle.id, plate: vehicle.plate, label: vehicle.label },
    driver: personOf(who),
    route: sectorOf && { id: sectorOf.id, name: sectorOf.name },
    visitsDone: visits.filter(({ outcome }) => !['PENDING', 'SKIPPED'].includes(outcome)).length,
    visitsPlanned: visits.length,
    soldTtc: '0',
    collected: '0',
    openAnomalies: 0,
    version: 1,
    device: vehicle.device,
    openingCash: '0',
    odometer: { start: null, end: null },
    startedAt: null,
    returnedAt: null,
    loading: null,
    visits,
    reconciliation: null,
    ...extra,
  };
};

const checkLine = (
  index: number,
  loaded: string,
  sold: string,
  free: string,
  returned: string,
  counted?: string,
): Check['lines'][number] => {
  const product = found(PRODUCTS[index]);
  const expected = add(subtract(subtract(loaded, sold), free), returned);
  return {
    ...{ productId: product.id, sku: product.sku, nameFr: product.nameFr, nameAr: product.nameAr },
    ...{ lotId: null, lotNumber: null, unit: product.unit.nameFr },
    ...{ loaded, sold, free, returned, expected, counted: counted ?? expected },
    difference: subtract(counted ?? expected, expected),
  };
};
const checkOf = (
  lines: Check['lines'],
  cash: { expected: string; counted: string },
  checks: string,
  extra: Partial<Check> = {},
): Check => ({
  id: uuid(),
  status: 'DRAFT',
  cash: { ...cash, difference: subtract(cash.counted, cash.expected) },
  checks: { expected: checks, counted: checks },
  stockDifferenceValue: sum(
    lines.map((line) => multiply(line.difference, productOf(line.productId).pmp)),
  ),
  chargedToDriver: '0',
  comment: null,
  lines,
  validatedAt: null,
  ...extra,
});

const FULL: [number, string][] = [
  [0, '12'],
  [1, '18'],
  [4, '60'],
  [5, '25'],
  [8, '20'],
  [9, '80'],
];
const TOURS: TourDetail[] = [
  newTour(PARTNER, HOCINE, COAST),
  newTour(MASTER, HOCINE, EAST, {
    status: 'OPEN',
    version: 3,
    openingCash: '10000',
    startedAt: at(0, '06:48'),
    odometer: { start: 84210, end: null },
    soldTtc: '184320.5',
    collected: '96400',
    loading: slip(118, FULL, true),
    visits: visitsOf(EAST, ['SALE', 'SALE', ['NO_SALE', 'Encore du stock'], 'COLLECTION_ONLY']),
  }),
  newTour(HILUX, RACHID, MITIDJA, {
    status: 'RETURNED',
    version: 4,
    openingCash: '8000',
    startedAt: at(0, '06:30'),
    returnedAt: at(0, '14:55'),
    odometer: { start: 121480, end: 121614 },
    soldTtc: '212940',
    collected: '151200',
    loading: slip(117, FULL.slice(0, 5), true),
    visits: visitsOf(MITIDJA, ['SALE', 'SALE', 'CLOSED_SHOP', 'SALE'], 7),
    reconciliation: checkOf(
      [
        checkLine(0, '288', '216', '0', '0'),
        checkLine(1, '432', '360', '0', '6'),
        checkLine(4, '360', '282', '6', '0', '70'),
        checkLine(5, '250', '180', '0', '0'),
        checkLine(8, '480', '360', '36', '0'),
      ],
      { expected: '119200', counted: '118700' },
      '40000',
    ),
  }),
];
const past = (days: number, no: number, sold: string, collected: string) =>
  newTour(JUMPER, MOURAD, EAST, {
    status: 'RECONCILED',
    tourDate: day(days),
    version: 5,
    openingCash: '10000',
    startedAt: at(days, '06:41'),
    returnedAt: at(days, '16:12'),
    odometer: { start: 60120, end: 60232 },
    soldTtc: sold,
    collected,
    loading: slip(no, FULL, true),
    visits: visitsOf(EAST, ['SALE', 'SALE', 'SALE', 'NO_SALE', 'SALE', 'SALE']),
    reconciliation: checkOf(
      [checkLine(0, '288', '264', '0', '0'), checkLine(1, '432', '408', '0', '0')],
      { expected: '142300', counted: '142300' },
      '0',
      { status: 'VALIDATED', validatedAt: at(days, '16:40') },
    ),
  });
TOURS.push(
  newTour(JUMPER, MOURAD, EAST, {
    status: 'RETURNED',
    tourDate: day(-1),
    version: 4,
    openingCash: '10000',
    startedAt: at(-1, '06:55'),
    returnedAt: at(-1, '17:20'),
    odometer: { start: 60232, end: 60348 },
    soldTtc: '178260',
    collected: '132800',
    loading: slip(116, FULL.slice(0, 4), true),
    visits: visitsOf(EAST, ['SALE', 'SALE', 'SALE', 'NO_SALE', 'SALE', 'SALE']),
    reconciliation: checkOf(
      [
        checkLine(0, '288', '240', '0', '0'),
        checkLine(1, '432', '384', '0', '0'),
        checkLine(4, '360', '300', '0', '0'),
        checkLine(5, '250', '200', '0', '0'),
      ],
      { expected: '142800', counted: '142800' },
      '0',
    ),
  }),
  past(-2, 115, '194400', '142300'),
  past(-3, 114, '201750', '142300'),
  { ...past(-2, 113, '168900', '120400'), vehicle: found(TOURS[1]).vehicle },
  { ...past(-3, 112, '99300', '80000'), vehicle: found(TOURS[0]).vehicle },
);

const anomaly = (
  tour: TourDetail,
  code: string,
  type: string,
  label: string,
  details: VanAnomaly['details'],
): VanAnomaly => {
  tour.openAnomalies += 1;
  return {
    id: uuid(),
    kind: code === 'CREDIT_LIMIT_EXCEEDED' ? code : 'OTHER',
    code,
    status: 'OPEN',
    tour: { id: tour.id, number: tour.number },
    entity: { type, id: uuid(), label },
    details,
    createdAt: at(0, '11:20'),
    resolution: null,
    resolvedAt: null,
  };
};
const back = found(TOURS[2]);
const onRoad = found(TOURS[1]);
const YEAR = TODAY.slice(0, 4);
const ANOMALIES: VanAnomaly[] = [
  anomaly(back, 'CREDIT_NOTE_DUE', 'stock_operation', `BR-T2-${YEAR}-000009`, {
    client: found(CLIENTS[1]).legalName,
  }),
  anomaly(onRoad, 'CREDIT_LIMIT_EXCEEDED', 'sales_document', `FAC-T1-${YEAR}-000031`, {
    client: found(CLIENTS[2]).legalName,
    limit: '900000',
    exposure: '934820',
  }),
];

const tourOf = (id: string) => found(TOURS.find((tour) => tour.id === id));
const vanOf = (id: string) => found(VEHICLES.find((item) => item.id === id));
const present = (item: Vehicle): Vehicle => {
  const tour = TOURS.find(
    ({ vehicle, status }) =>
      vehicle.id === item.id && ['LOADED', 'OPEN', 'RETURNED'].includes(status),
  );
  return {
    ...item,
    currentTour: tour ? { id: tour.id, number: tour.number, status: tour.status } : null,
  };
};
const holding = (tour: TourDetail, version: number) => {
  if (tour.version !== version) throw new MockProblem('resource.version_conflict');
  tour.version += 1;
};
let slipNo = 118;

export const tours: MockArea = () => [
  route(api.vehicles.list, () => ({ items: VEHICLES.map(present) })),
  route(api.vehicles.create, ({ body }) => {
    if (VEHICLES.some(({ plate }) => plate === body.plate))
      throw new MockProblem('resource.already_exists', {
        fields: [{ path: 'plate', code: 'already_exists' }],
      });
    const who = DRIVERS.find(({ id }) => id === body.defaultDriverId);
    const created: Vehicle = {
      ...van(VEHICLES.length + 1, body.plate, '', '0', HOCINE, null),
      label: body.label ?? null,
      capacityKg: body.capacityKg ?? null,
      defaultDriver: who ? personOf(who) : null,
    };
    VEHICLES.push(created);
    return created;
  }),
  route(api.vehicles.update, ({ params, body }) => {
    const item = vanOf(params.id);
    const who = DRIVERS.find(({ id }) => id === body.defaultDriverId);
    return present(
      Object.assign(item, {
        plate: body.plate ?? item.plate,
        label: body.label ?? null,
        capacityKg: body.capacityKg ?? null,
        defaultDriver: who ? personOf(who) : null,
        version: item.version + 1,
      }),
    );
  }),
  route(api.vehicles.archive, ({ params }) =>
    Object.assign(vanOf(params.id), { isArchived: true }),
  ),
  route(api.vehicles.invite, ({ params }) => {
    const item = vanOf(params.id);
    const device: NonNullable<Vehicle['device']> = {
      ...{ id: uuid(), code: 'T5', status: 'PENDING', appVersion: null },
      ...{ lastSyncAt: null, quarantine: null },
    };
    item.device = device;
    const waiting = TOURS.find(
      ({ vehicle, status }) => vehicle.id === item.id && status === 'LOADED',
    );
    if (waiting) waiting.device = device;
    return { code: '7KQ4MHX29P', expiresAt: at(2), device };
  }),
  route(api.vehicles.withdrawDevice, ({ params }) => {
    const item = vanOf(params.id);
    const tour = TOURS.find(
      ({ vehicle, status }) => vehicle.id === item.id && ['LOADED', 'OPEN'].includes(status),
    );
    if (tour?.device) tour.device = { ...tour.device, status: 'RETIRED' };
    item.device = null;
    return present(item);
  }),
  route(api.vehicles.retryDevice, ({ params }) => {
    const item = vanOf(params.id);
    if (item.device) item.device = { ...item.device, status: 'ACTIVE', quarantine: null };
    return present(item);
  }),
  route(api.vanDrivers.list, () => ({ items: DRIVERS })),

  route(api.deliveryRoutes.list, () => ({
    items: ROUTES.map(({ stops: _stops, ...item }) => item),
  })),
  route(api.deliveryRoutes.get, ({ params }) => found(ROUTES.find(({ id }) => id === params.id))),
  route(api.deliveryRoutes.create, ({ body }) => {
    const created = {
      ...sector(body.code, body.name, body.weekdays, clientsAt(body.stops)),
    };
    ROUTES.push(created);
    return created;
  }),
  route(api.deliveryRoutes.update, ({ params, body }) => {
    const item = found(ROUTES.find(({ id }) => id === params.id));
    const { stops, stopCount } = sector('', '', [], clientsAt(body.stops ?? []));
    return Object.assign(item, {
      name: body.name ?? item.name,
      weekdays: body.weekdays ?? item.weekdays,
      ...(body.stops ? { stops, stopCount } : {}),
      isArchived: body.isArchived ?? item.isArchived,
      version: item.version + 1,
    });
  }),

  route(api.vanTours.list, ({ query }) =>
    page(
      TOURS.filter(
        (tour) =>
          (!query.status || tour.status === query.status) &&
          (!query.vehicleId || tour.vehicle.id === query.vehicleId) &&
          (!query.driverId || tour.driver.id === query.driverId) &&
          (!query.from || tour.tourDate >= query.from) &&
          (!query.to || tour.tourDate <= query.to),
      ).slice(0, query.limit),
    ),
  ),
  route(api.vanTours.readiness, ({ query }) => ({
    document: vansMaySell ? ('BL' as const) : null,
    refused: (ROUTES.find(({ id }) => id === query.routeId)?.stops ?? []).flatMap((stop) => {
      const client = found(CLIENTS.find(({ id }) => id === stop.clientId));
      const reason = client.isBlocked
        ? ('BLOCKED' as const)
        : client.isRegular
          ? null
          : ('NOT_REGULAR' as const);
      return reason
        ? [{ clientId: client.id, name: client.legalName, nameAr: client.legalNameAr, reason }]
        : [];
    }),
  })),
  route(api.vanTours.get, ({ params }) => ({ ...tourOf(params.id) })),
  route(api.vanTours.create, ({ body }) => {
    const created = newTour(
      vanOf(body.vehicleId),
      found(DRIVERS.find(({ id }) => id === body.driverId)),
      ROUTES.find(({ id }) => id === body.routeId) ?? null,
      { tourDate: body.tourDate },
    );
    TOURS.unshift(created);
    return created;
  }),
  route(api.vanTours.update, ({ params, body }) => {
    const tour = tourOf(params.id);
    holding(tour, body.version);
    const sectorOf = ROUTES.find(({ id }) => id === body.routeId) ?? null;
    const visits = sectorOf ? visitsOf(sectorOf, []) : [];
    const who = DRIVERS.find(({ id }) => id === body.driverId);
    Object.assign(tour, {
      tourDate: body.tourDate ?? tour.tourDate,
      driver: who ? personOf(who) : tour.driver,
      route: sectorOf && { id: sectorOf.id, name: sectorOf.name },
      visits,
      visitsPlanned: visits.length,
    });
    return { ...tour };
  }),
  route(api.vanTours.load, ({ params, body }) => {
    const tour = tourOf(params.id);
    const short = body.lines.filter((line) => {
      const product = productOf(line.productId);
      const wanted = multiply(line.quantity, packOf(product, line.packagingId).baseQuantity);
      const shelf = product.stock.find(({ warehouseId }) => warehouseId === body.fromWarehouseId);
      return compare(wanted, shelf?.onHand ?? '0') > 0;
    });
    if (short.length > 0)
      throw new MockProblem('inventory.insufficient_stock', {
        fields: short.map(({ productId }) => ({
          path: `products.${productId}`,
          code: 'insufficient',
        })),
      });
    holding(tour, body.version);
    const depot = found(WAREHOUSES.find(({ id }) => id === body.fromWarehouseId));
    slipNo += 1;
    Object.assign(tour, {
      status: 'LOADED',
      openingCash: body.float?.amount ?? '0',
      loading: {
        ...slip(slipNo, [], false),
        from: { id: depot.id, code: depot.code, name: depot.name },
        lines: body.lines.map((line) =>
          slipLine(line.productId, line.packagingId, line.quantity, false),
        ),
      },
    });
    return { ...tour };
  }),
  route(api.vanTours.cancel, ({ params, body }) => {
    const tour = tourOf(params.id);
    holding(tour, body.version);
    return { ...Object.assign(tour, { status: 'CANCELLED', visits: [], visitsPlanned: 0 }) };
  }),
  route(api.vanTours.reconcile, ({ params, body }) => {
    const tour = tourOf(params.id);
    holding(tour, body.version);
    const { counted } = body;
    const known =
      tour.reconciliation ??
      checkOf(
        (tour.loading?.lines ?? []).map((line) =>
          checkLine(
            PRODUCTS.findIndex(({ id }) => id === line.productId),
            ...([line.quantity, '0', '0', '0'] as const),
          ),
        ),
        { expected: tour.collected, counted: tour.collected },
        '0',
      );
    const lines = known.lines.map((line) => {
      const typed = counted?.lines.find(({ productId }) => productId === line.productId);
      const quantity = typed?.quantity ?? line.counted;
      return { ...line, counted: quantity, difference: subtract(quantity, line.expected) };
    });
    tour.status = 'RECONCILED';
    tour.reconciliation = checkOf(
      lines,
      { expected: known.cash.expected, counted: counted?.cash ?? known.cash.counted },
      known.checks.expected,
      {
        status: 'VALIDATED',
        chargedToDriver: body.chargedToDriver ?? '0',
        comment: body.comment ?? null,
        validatedAt: new Date().toISOString(),
      },
    );
    return { ...tour };
  }),

  route(api.vanAnomalies.list, ({ query }) =>
    page(
      ANOMALIES.filter(
        (item) =>
          (!query.status || item.status === query.status) &&
          (!query.tourId || item.tour?.id === query.tourId),
      ),
    ),
  ),
  route(api.vanAnomalies.resolve, ({ params, body }) => {
    const item = found(ANOMALIES.find(({ id }) => id === params.id));
    Object.assign(item, { ...body, resolvedAt: new Date().toISOString() });
    if (item.tour) tourOf(item.tour.id).openAnomalies -= 1;
    return nothing;
  }),
];

const clientsAt = (ids: readonly string[]) =>
  ids.map((id) => CLIENTS.findIndex((client) => client.id === id));
