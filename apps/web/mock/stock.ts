import { api, type ResponseOf } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import type { z } from 'zod';
import {
  add,
  compare,
  isNegative,
  isZero,
  multiply,
  negate,
  round,
  subtract,
  sum,
} from '../src/decimal.js';
import { packOf, productOf } from './catalog.js';
import { lotNamed, lotsIn, shiftLot } from './lots.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import {
  at,
  day,
  DEPOT_A,
  DEPOT_B,
  PRODUCTS,
  TODAY,
  WAREHOUSES,
  type SampleProduct,
} from './world.js';

type Count = z.infer<typeof api.inventoryCountSummary>;
type Movement = api.StockMovement;

const refOf = (product: SampleProduct) => ({
  productId: product.id,
  sku: product.sku,
  nameFr: product.nameFr,
  nameAr: product.nameAr,
  unitCode: product.unit.code,
});
const holdOf = (product: SampleProduct, warehouseId: string) => {
  const known = product.stock.find((item) => item.warehouseId === warehouseId);
  if (known) return known;
  const created = { warehouseId, onHand: '0', reserved: '0' };
  product.stock.push(created);
  return created;
};
export const onHandOf = (product: SampleProduct): string =>
  sum(product.stock.map(({ onHand }) => onHand));

const MOVEMENTS: Movement[] = [];
export function move(
  product: SampleProduct,
  warehouseId: string,
  quantity: string,
  type: api.StockOperationType,
  reference: string,
  extra: Partial<Movement> = {},
): Movement {
  const hold = holdOf(product, warehouseId);
  hold.onHand = add(hold.onHand, quantity);
  const movement: Movement = {
    id: uuid(),
    ...refOf(product),
    lot: null,
    operationId: uuid(),
    type,
    reference,
    warehouseId,
    packagingId: null,
    packagingQuantity: null,
    quantity,
    quantityAfter: onHandOf(product),
    unitCost: product.pmp,
    value: round(multiply(quantity, product.pmp), 2),
    pmpAfter: product.pmp,
    occurredAt: new Date().toISOString(),
    ...extra,
  };
  MOVEMENTS.unshift(movement);
  return movement;
}

// A past that adds up to today's stock, for every product.
PRODUCTS.forEach((product, seat) => {
  let after = onHandOf(product);
  const past: [api.StockOperationType, string, string, number][] = [
    ['SALE_ISSUE', '-240', `FA-${TODAY.slice(0, 4)}-000417`, 0],
    ['SALE_ISSUE', String(-120 - seat * 12), `BL-${TODAY.slice(0, 4)}-003391`, -1],
    ['PURCHASE_RECEIPT', '1920', `BR-${TODAY.slice(0, 4)}-000212`, -4],
    ['SALE_RETURN', '24', `AV-${TODAY.slice(0, 4)}-000031`, -6],
    ['LOSS', '-6', `OS-${TODAY.slice(0, 4)}-000018`, -9],
    ['TRANSFER_IN', '480', `BT-${TODAY.slice(0, 4)}-000046`, -12],
  ];
  for (const [type, quantity, reference, days] of past) {
    MOVEMENTS.push({
      id: uuid(),
      ...refOf(product),
      operationId: uuid(),
      type,
      reference,
      warehouseId: type === 'TRANSFER_IN' ? DEPOT_B.id : DEPOT_A.id,
      lot: lotsIn(product, DEPOT_A.id).at(days % 2)?.lot ?? null,
      packagingId: null,
      packagingQuantity: null,
      quantity,
      quantityAfter: after,
      unitCost: product.pmp,
      value: round(multiply(quantity, product.pmp), 2),
      pmpAfter: product.pmp,
      occurredAt: at(days),
    });
    after = subtract(after, quantity);
  }
});
MOVEMENTS.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

/** Shipped and not yet received, over every transfer. */
const onRoad = (productId: string) =>
  sum(
    TRANSFERS.filter(({ status }) => status === 'IN_TRANSIT' || status === 'PARTIALLY_RECEIVED')
      .flatMap(({ lines }) => lines)
      .filter((line) => line.productId === productId)
      .map((line) => subtract(line.quantity, line.receivedQuantity)),
  );

const levelOf = (product: SampleProduct, warehouseId?: string): api.StockLevel => {
  const holds = product.stock.filter((item) => !warehouseId || item.warehouseId === warehouseId);
  const onHand = sum(holds.map((item) => item.onHand));
  const reserved = sum(holds.map((item) => item.reserved));
  return {
    ...refOf(product),
    onHand,
    reserved,
    available: subtract(onHand, reserved),
    inTransit: warehouseId ? '0' : onRoad(product.id),
    minQuantity: product.minStock,
    isLow: compare(onHand, product.minStock) <= 0,
    warehouses: holds.map((item) => ({
      ...item,
      available: subtract(item.onHand, item.reserved),
    })),
    pmp: product.pmp,
    stockValue: round(multiply(onHandOf(product), product.pmp), 2),
  };
};

// Counts -------------------------------------------------------------------------------

interface SampleCount extends Count {
  sheet: {
    id: string;
    product: SampleProduct;
    lot: api.LotRef | null;
    expected: string;
    counted: string | null;
    note: string | null;
  }[];
}
const sheetOf = (warehouseId: string, products: readonly SampleProduct[], counted = 0) =>
  products
    .filter((product) => !isZero(holdOf(product, warehouseId).onHand))
    .flatMap((product): Pick<SampleCount['sheet'][number], 'product' | 'lot' | 'expected'>[] => {
      const lots = lotsIn(product, warehouseId);
      return lots.length > 0
        ? lots.map(({ lot, onHand }) => ({ product, lot, expected: onHand }))
        : [{ product, lot: null, expected: holdOf(product, warehouseId).onHand }];
    })
    .map((line, index) => {
      const real = index === 1 ? subtract(line.expected, '12') : line.expected;
      return { ...line, id: uuid(), counted: index < counted ? real : null, note: null };
    });
const summarize = (count: SampleCount): Count => {
  const { sheet, ...rest } = count;
  return {
    ...rest,
    lineCount: sheet.length,
    countedCount: sheet.filter(({ counted }) => counted !== null).length,
  };
};
const COUNTS: SampleCount[] = [
  {
    id: uuid(),
    number: null,
    warehouseId: DEPOT_A.id,
    status: 'COUNTING',
    countDate: TODAY,
    isPartial: false,
    notes: 'Inventaire de fin d’année',
    lineCount: 0,
    countedCount: 0,
    version: 1,
    sheet: sheetOf(DEPOT_A.id, PRODUCTS, 4),
  },
  {
    id: uuid(),
    number: `IN-${TODAY.slice(0, 4)}-000011`,
    warehouseId: DEPOT_B.id,
    status: 'VALIDATED',
    countDate: day(-31),
    isPartial: true,
    notes: null,
    lineCount: 0,
    countedCount: 0,
    version: 3,
    sheet: sheetOf(DEPOT_B.id, PRODUCTS.slice(0, 5), 5),
  },
];
const countOf = (id: string) => found(COUNTS.find((item) => item.id === id));

// Transfers ----------------------------------------------------------------------------

const TRANSFERS: api.StockTransfer[] = [];
type TransferLines = { productId: string; packagingId: string; quantity: string }[];
const transferLines = (lines: TransferLines): api.StockTransfer['lines'] =>
  lines.map((line, index) => {
    const product = productOf(line.productId);
    const pack = packOf(product, line.packagingId);
    return {
      id: uuid(),
      lineNo: index + 1,
      ...refOf(product),
      lot: null,
      packagingId: pack.id,
      packagingNameFr: pack.nameFr,
      packagingNameAr: pack.nameAr,
      baseQuantityPerPackaging: pack.baseQuantity,
      lot: null,
      packagingQuantity: line.quantity,
      quantity: multiply(line.quantity, pack.baseQuantity),
      receivedQuantity: '0',
      discrepancyReason: null,
    };
  });
const newTransfer = (
  from: string,
  to: string,
  lines: TransferLines,
  extra: Partial<api.StockTransfer> = {},
): api.StockTransfer => ({
  id: uuid(),
  number: null,
  status: 'DRAFT',
  fromWarehouseId: from,
  toWarehouseId: to,
  transferDate: TODAY,
  notes: null,
  shippedAt: null,
  shippedBy: null,
  receivedAt: null,
  receivedBy: null,
  lines: transferLines(lines),
  version: 1,
  ...extra,
});
const some = (...picks: [number, string][]): TransferLines =>
  picks.flatMap(([index, quantity]) => {
    const product = PRODUCTS[index];
    const pack = product?.packagings.at(-1);
    return product && pack ? [{ productId: product.id, packagingId: pack.id, quantity }] : [];
  });
let transferNo = 47;
TRANSFERS.push(
  newTransfer(DEPOT_A.id, DEPOT_B.id, some([0, '20'], [3, '15'], [6, '30']), {
    number: `BT-${TODAY.slice(0, 4)}-000047`,
    status: 'IN_TRANSIT',
    shippedAt: at(0, '07:40'),
    shippedBy: 'Karim Benali',
    version: 2,
  }),
  newTransfer(DEPOT_A.id, DEPOT_B.id, some([1, '10'], [8, '40'])),
  newTransfer(DEPOT_B.id, DEPOT_A.id, some([4, '8']), {
    number: `BT-${TODAY.slice(0, 4)}-000046`,
    status: 'RECEIVED',
    transferDate: day(-12),
    shippedAt: at(-12),
    shippedBy: 'Karim Benali',
    receivedAt: at(-12, '15:05'),
    receivedBy: 'Samir Haddad',
    version: 3,
  }),
);
for (const line of TRANSFERS[2]?.lines ?? []) line.receivedQuantity = line.quantity;
for (const { status, fromWarehouseId, lines } of TRANSFERS) {
  if (status === 'DRAFT') continue;
  for (const line of lines) {
    line.lot = lotsIn(productOf(line.productId), fromWarehouseId)[0]?.lot ?? null;
  }
}
const transferOf = (id: string) => found(TRANSFERS.find((item) => item.id === id));
const sameVersion = (known: number, sent: number) => {
  if (known !== sent) throw new MockProblem('resource.version_conflict');
};

const OPERATIONS = new Map<string, api.StockOperation>();
type Access = ResponseOf<typeof api.warehouses.userAccess>['items'];
const ACCESS = new Map<string, Access>();
let operationNo = 19;

export const stock: MockArea = () => [
  route(api.warehouses.create, ({ body }) => {
    const created: api.Warehouse = {
      id: uuid(),
      code: body.code,
      name: body.name,
      nameAr: body.nameAr ?? null,
      kind: body.kind ?? 'DEPOT',
      address: body.address ?? null,
      isDefault: false,
      isArchived: false,
      canIssue: true,
      canReceive: true,
      version: 1,
    };
    WAREHOUSES.push(created);
    return created;
  }),
  route(api.warehouses.update, ({ params, body }) => {
    const item = found(WAREHOUSES.find(({ id }) => id === params.id));
    sameVersion(item.version, body.version);
    if (body.isDefault) for (const other of WAREHOUSES) other.isDefault = false;
    return Object.assign(item, body, { version: item.version + 1 });
  }),
  route(api.warehouses.archive, ({ params }) => {
    const item = found(WAREHOUSES.find(({ id }) => id === params.id));
    if (PRODUCTS.some((product) => !isZero(holdOf(product, item.id).onHand)))
      throw new MockProblem('resource.in_use');
    return Object.assign(item, { isArchived: true, version: item.version + 1 });
  }),
  route(api.warehouses.userAccess, ({ params }) => ({ items: ACCESS.get(params.id) ?? [] })),
  route(api.warehouses.setUserAccess, ({ params, body }) => {
    ACCESS.set(params.id, body.items);
    return { items: body.items };
  }),

  route(api.stock.levels, ({ query }) =>
    page(
      PRODUCTS.filter(
        (item) =>
          item.status !== 'ARCHIVED' &&
          matches(query.q, item.sku, item.nameFr, item.nameAr) &&
          (!query.familyId || item.familyId === query.familyId),
      )
        .map((item) => levelOf(item, query.warehouseId))
        .filter((item) =>
          query.show === 'low' ? item.isLow : query.show !== 'negative' || isNegative(item.onHand),
        ),
    ),
  ),
  route(api.stock.movements, ({ query }) =>
    page(
      MOVEMENTS.filter(
        (item) =>
          (!query.productId || item.productId === query.productId) &&
          (!query.warehouseId || item.warehouseId === query.warehouseId) &&
          (!query.type || item.type === query.type) &&
          (!query.from || item.occurredAt.slice(0, 10) >= query.from) &&
          (!query.to || item.occurredAt.slice(0, 10) <= query.to),
      ).slice(0, 60),
    ),
  ),
  route(api.stock.setThresholds, ({ body }) => ({
    items: body.items.map((item) => ({
      ...item,
      reorderQuantity: item.reorderQuantity ?? null,
      maxQuantity: item.maxQuantity ?? null,
    })),
  })),
  route(api.stockOperations.get, ({ params }) => found(OPERATIONS.get(params.id))),
  route(api.stockOperations.create, ({ body }) => {
    const number = `OS-${TODAY.slice(0, 4)}-${String(operationNo++).padStart(6, '0')}`;
    const operation: api.StockOperation = {
      id: uuid(),
      type: body.type,
      status: 'VALIDATED',
      number,
      operationDate: TODAY,
      reason: body.reason,
      reversesId: null,
      reversedById: null,
      salesDocumentId: null,
      purchaseDocumentId: null,
      transferId: null,
      inventoryCountId: null,
      validatedAt: new Date().toISOString(),
      validatedBy: 'Karim Benali',
      movements: body.lines.map((line) => {
        const product = productOf(line.productId);
        const pack = packOf(product, line.packagingId);
        const quantity = multiply(line.quantity, pack.baseQuantity);
        const signed = body.type === 'LOSS' ? negate(quantity) : quantity;
        const lot = lotNamed(product, line) ?? lotsIn(product, body.warehouseId)[0]?.lot ?? null;
        if (lot) shiftLot(lot.lotId, body.warehouseId, signed);
        return move(product, body.warehouseId, signed, body.type, number, { lot });
      }),
    };
    OPERATIONS.set(operation.id, operation);
    return operation;
  }),

  route(api.inventoryCounts.list, ({ query }) =>
    page(COUNTS.filter((item) => !query.status || item.status === query.status).map(summarize)),
  ),
  route(api.inventoryCounts.get, ({ params }) => summarize(countOf(params.id))),
  route(api.inventoryCounts.lines, ({ params, query }) =>
    page(
      countOf(params.id)
        .sheet.map((line): api.InventoryCountLine => {
          const difference = line.counted === null ? null : subtract(line.counted, line.expected);
          return {
            id: line.id,
            ...refOf(line.product),
            lot: line.lot,
            expectedQuantity: line.expected,
            countedQuantity: line.counted,
            difference,
            differenceValue:
              difference === null ? null : round(multiply(difference, line.product.pmp), 2),
            note: line.note,
          };
        })
        .filter(
          (line) =>
            matches(query.q, line.sku, line.nameFr, line.nameAr) &&
            (query.show === 'missing'
              ? line.countedQuantity === null
              : query.show !== 'different' ||
                (line.difference !== null && !isZero(line.difference))),
        ),
    ),
  ),
  route(api.inventoryCounts.create, ({ body }) => {
    const only = body.only;
    const products = PRODUCTS.filter(
      (item) =>
        (!only?.familyId || item.familyId === only.familyId) &&
        (!only?.productIds || only.productIds.includes(item.id)),
    );
    const created: SampleCount = {
      id: uuid(),
      number: null,
      warehouseId: body.warehouseId,
      status: 'COUNTING',
      countDate: TODAY,
      isPartial: Boolean(only),
      notes: body.notes ?? null,
      lineCount: 0,
      countedCount: 0,
      version: 1,
      sheet: sheetOf(body.warehouseId, products),
    };
    COUNTS.unshift(created);
    return summarize(created);
  }),
  route(api.inventoryCounts.saveLines, ({ params, body }) => {
    const count = countOf(params.id);
    for (const input of body.lines) {
      const product = productOf(input.productId);
      const counted =
        input.counted &&
        sum(
          input.counted.map(({ packagingId, quantity }) =>
            multiply(quantity, packOf(product, packagingId).baseQuantity),
          ),
        );
      const lot = lotNamed(product, input);
      const line = count.sheet.find(
        (item) => item.product.id === product.id && item.lot?.lotId === lot?.lotId,
      );
      if (line) Object.assign(line, { counted, note: input.note ?? line.note });
      else
        count.sheet.push({
          id: uuid(),
          product,
          lot,
          expected: lot ? '0' : holdOf(product, count.warehouseId).onHand,
          counted,
          note: input.note ?? null,
        });
    }
    return summarize(count);
  }),
  route(api.inventoryCounts.validate, ({ params }) => {
    const count = countOf(params.id);
    const number = `IN-${TODAY.slice(0, 4)}-000012`;
    for (const line of count.sheet) {
      if (line.counted === null) continue;
      const difference = subtract(line.counted, line.expected);
      if (isZero(difference)) continue;
      move(line.product, count.warehouseId, difference, 'INVENTORY_COUNT', number, {
        lot: line.lot,
      });
      if (line.lot) shiftLot(line.lot.lotId, count.warehouseId, difference);
    }
    Object.assign(count, { status: 'VALIDATED', number, version: count.version + 1 });
    return summarize(count);
  }),
  route(api.inventoryCounts.discard, ({ params }) => {
    const count = countOf(params.id);
    Object.assign(count, { status: 'DISCARDED', version: count.version + 1 });
    return summarize(count);
  }),

  route(api.stockTransfers.list, ({ query }) =>
    page(
      TRANSFERS.filter(
        (item) =>
          matches(query.q, item.number) &&
          (query.status ? item.status === query.status : item.status !== 'DISCARDED') &&
          (!query.warehouseId ||
            item.fromWarehouseId === query.warehouseId ||
            item.toWarehouseId === query.warehouseId),
      ).map(({ lines, ...item }) => ({ ...item, lineCount: lines.length })),
    ),
  ),
  route(api.stockTransfers.get, ({ params }) => transferOf(params.id)),
  route(api.stockTransfers.create, ({ body }) => {
    const created = newTransfer(body.fromWarehouseId, body.toWarehouseId, body.lines, {
      notes: body.notes ?? null,
    });
    TRANSFERS.unshift(created);
    return created;
  }),
  route(api.stockTransfers.update, ({ params, body }) => {
    const item = transferOf(params.id);
    sameVersion(item.version, body.version);
    return Object.assign(item, {
      fromWarehouseId: body.fromWarehouseId,
      toWarehouseId: body.toWarehouseId,
      notes: body.notes ?? null,
      lines: transferLines(body.lines),
      version: item.version + 1,
    });
  }),
  route(api.stockTransfers.discard, ({ params }) => {
    const item = transferOf(params.id);
    return Object.assign(item, { status: 'DISCARDED', version: item.version + 1 });
  }),
  route(api.stockTransfers.ship, ({ params, body }) => {
    const item = transferOf(params.id);
    sameVersion(item.version, body.version);
    const number = `BT-${TODAY.slice(0, 4)}-${String(++transferNo).padStart(6, '0')}`;
    for (const line of item.lines) {
      const product = productOf(line.productId);
      line.lot = lotsIn(product, item.fromWarehouseId)[0]?.lot ?? null;
      if (line.lot) shiftLot(line.lot.lotId, item.fromWarehouseId, negate(line.quantity));
      move(product, item.fromWarehouseId, negate(line.quantity), 'TRANSFER_OUT', number, {
        lot: line.lot,
      });
    }
    return Object.assign(item, {
      number,
      status: 'IN_TRANSIT',
      shippedAt: new Date().toISOString(),
      shippedBy: 'Karim Benali',
      version: item.version + 1,
    });
  }),
  route(api.stockTransfers.receive, ({ params, body }) => {
    const item = transferOf(params.id);
    for (const input of body.lines) {
      const line = found(item.lines.find(({ id }) => id === input.lineId));
      line.receivedQuantity = add(line.receivedQuantity, input.quantity);
      line.discrepancyReason = input.discrepancyReason ?? line.discrepancyReason;
      if (!isZero(input.quantity))
        move(
          productOf(line.productId),
          item.toWarehouseId,
          input.quantity,
          'TRANSFER_IN',
          item.number ?? '',
          { lot: line.lot ?? null },
        );
    }
    const done =
      Boolean(body.close) ||
      item.lines.every((line) => compare(line.receivedQuantity, line.quantity) >= 0);
    return Object.assign(item, {
      status: done ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
      receivedAt: done ? new Date().toISOString() : null,
      receivedBy: done ? 'Karim Benali' : null,
      version: item.version + 1,
    });
  }),
];
