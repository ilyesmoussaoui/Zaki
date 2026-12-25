import { api } from '@zaki/contracts';
import { stockOperationPayload, type StockOperationRecord } from '@zaki/fiscal-engine';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stockOperationSerializer } from './use-cases/chain-serializer.js';
import { stockSlipPrint } from '@zaki/print';
import { stockTransferPrint } from './index.js';
import { createWorld, ok, type World } from '../../testing/trade/world.js';
import { goods, salesDocument, warehouse } from '../../testing/trade/fixtures.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w?.close());

/** 240 bottles at 50 DA in the depot, and a van on a tour. */
async function tour() {
  const c = await w.customer();
  const depot = await warehouse(w, c);
  const product = await goods(c);
  const carton = product.packagings.find((k) => k.level === 'CARTON')?.id ?? '';
  ok(
    await c.call(api.stockOperations.create, {
      body: {
        type: 'OPENING',
        reason: 'Stock de départ',
        warehouseId: depot,
        lines: [{ productId: product.id, packagingId: carton, quantity: '10', unitCost: '1200' }],
      },
    }),
  );
  const where = { tenant_id: c.tenantId, dossier_id: c.dossierId };
  const van = randomUUID();
  await w.t.insert('warehouses', {
    ...where,
    id: van,
    code: 'VAN-1',
    name: 'Fourgon',
    kind: 'VAN',
  });
  const node = randomUUID();
  await w.t.insert('sync_nodes', {
    tenant_id: c.tenantId,
    id: node,
    code: 'VAN1',
    name: 'Téléphone',
    kind: 'VAN_DEVICE',
    status: 'ACTIVE',
    public_key: 'none',
  });
  const vehicle = randomUUID();
  await w.t.insert('vehicles', { ...where, id: vehicle, plate: '01234-126-16', warehouse_id: van });
  const driver = randomUUID();
  await w.t.insert('sales_reps', { ...where, id: driver, code: 'KARIM', full_name: 'Karim' });
  const tourId = randomUUID();
  await w.t.insert('van_tours', {
    ...where,
    id: tourId,
    vehicle_id: vehicle,
    driver_id: driver,
    tour_date: '2026-06-15',
  });
  const { chainId } = await c.read((tx) => w.audit.openDeviceChain(tx, c.context(), node));
  const load = async (confirmed: string): Promise<string> => {
    const transferId = await c.validate((tx, v) =>
      w.vanStock.openTransfer(tx, v, {
        kind: 'VAN_LOADING',
        fromWarehouseId: depot,
        toWarehouseId: van,
        tourId,
        lines: [{ productId: product.id, packagingId: carton, lotId: null, quantity: '5' }],
      }),
    );
    await c.validate((tx, v) => w.vanStock.ship(tx, v, transferId));
    await c.validate((tx, v) =>
      w.vanStock.receive(tx, v, {
        transferId,
        lines: [{ productId: product.id, lotId: null, quantity: confirmed }],
        missing: 'SEND_BACK',
      }),
    );
    return transferId;
  };
  /** What the phone wrote, chained on its own chain, then sent. */
  const sell = async (quantity: string) => {
    const sale = await salesDocument(w, c, [product.id]);
    const record: StockOperationRecord = {
      id: randomUUID(),
      tenantId: c.tenantId,
      dossierId: c.dossierId,
      type: 'SALE_ISSUE',
      number: null,
      operationDate: '2026-06-15',
      salesDocumentId: sale.id,
      purchaseDocumentId: null,
      transferId: null,
      inventoryCountId: null,
      reversesId: null,
      reason: null,
      userId: c.userId,
      movements: [
        {
          lineNo: 1,
          warehouseId: van,
          productId: product.id,
          lotId: null,
          quantity: `-${quantity}`,
          packagingId: null,
          packagingQuantity: null,
          cost: null,
          costOfId: null,
          replacesCostId: null,
          salesLineId: sale.lines[0] ?? null,
          purchaseLineId: null,
        },
      ],
    };
    const result = await c.validate(async (tx, v) => {
      const stamp = await w.audit.append(
        tx,
        { ...v, nodeId: node, chainId },
        {
          type: 'STOCK_OPERATION',
          id: record.id,
          documentNumber: null,
          payload: stockOperationPayload(record),
        },
      );
      return w.vanStock.importOperation(tx, v, { record, stamp, series: null });
    });
    return { record, ...result };
  };
  const empty = (quantity: string) =>
    c.validate((tx, v) =>
      w.vanStock.empty(tx, v, {
        vanWarehouseId: van,
        toWarehouseId: depot,
        tourId,
        counted: [{ productId: product.id, lotId: null, quantity }],
        reason: 'Écart de tournée',
      }),
    );
  const level = async () => {
    const [row] = ok(await c.call(api.stock.levels, { query: { q: product.sku } })).items;
    const at = (id: string) => row?.warehouses.find((x) => x.warehouseId === id)?.onHand ?? '0';
    return { depot: at(depot), van: at(van), inTransit: row?.inTransit, value: row?.stockValue };
  };
  return { c, load, sell, empty, level };
}

describe('the stock of a van', () => {
  it('follows a tour from the loading to an empty van', async () => {
    const t = await tour();
    await t.load('114');
    // Six bottles were never put on board, so they are still in the depot.
    expect(await t.level()).toMatchObject({ depot: '126.0000', van: '114.0000' });

    const { record, anomalies } = await t.sell('100');
    expect(anomalies).toEqual([]);
    expect(await t.level()).toMatchObject({ van: '14.0000', value: '7000.0000' });
    // The verifier must find exactly what the phone hashed, although its cost came later.
    const stored = await t.c.read((tx) => stockOperationSerializer.payloads(tx, [record.id]));
    expect(stored.get(record.id)).toEqual(stockOperationPayload(record));

    const { transferId, difference } = await t.empty('12');
    expect(transferId).toBeTruthy();
    expect(difference).toBe('-100.0000');
    expect(await t.level()).toEqual({
      depot: '138.0000',
      van: '0',
      inTransit: '0.0000',
      value: '6900.0000',
    });
  });

  it('accepts a sale of more than was loaded, and says so', async () => {
    const t = await tour();
    await t.load('120');
    const { anomalies } = await t.sell('125');
    expect(anomalies).toMatchObject([{ code: 'van_stock_negative', quantity: '-5.0000' }]);
    // Two bottles are left on board: seven more than the ledger knew.
    expect((await t.empty('2')).difference).toBe('350.0000');
    expect(await t.level()).toMatchObject({ depot: '122.0000', van: '0' });
  });

  it('gives the loading slip everything it prints', async () => {
    const t = await tour();
    const id = await t.load('120');
    const slip = await t.c.read((tx) => stockTransferPrint(tx, t.c.context(), id));
    const company = { legalName: 'SARL Essai', address: 'Alger' };
    expect(stockSlipPrint.parse({ ...slip, company })).toMatchObject({
      slipType: 'LOADING',
      to: { name: 'Fourgon' },
      transport: { driverName: 'Karim', vehiclePlate: '01234-126-16' },
      lines: [{ packagingLabel: 'Carton', packagingQuantity: '5.0000', baseQuantity: '120.0000' }],
      proof: { sequenceNo: '2' },
    });
  });

  it('refuses to load what the depot does not have', async () => {
    const t = await tour();
    await t.load('120');
    await t.load('120');
    await expect(t.load('120')).rejects.toMatchObject({ code: 'inventory.insufficient_stock' });
  });
});
