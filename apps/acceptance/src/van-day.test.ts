import { api } from '@zaki/contracts';
import { D } from '@zaki/fiscal-engine';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { World } from '../../api/src/testing/sales-world.js';
import {
  addStop,
  arrive,
  collect,
  leave,
  sell,
  spend,
  startTour,
  takeBack,
} from '../../mobile-van/src/engine/index.js';
import type { Van } from '../../mobile-van/src/van.js';
import {
  closeRight,
  createFleet,
  createOffice,
  held,
  loadVan,
  network,
  ok,
  pair,
  reconcile,
  sendAll,
  setTime,
} from './van.js';

let world: World;
beforeAll(async () => {
  world = await createOffice();
  setTime(world, '2026-06-15T06:30:00.000Z');
});
afterAll(async () => {
  await world.close();
});
afterEach(() => {
  network.isUp = true;
  network.lose = () => false;
});

const at = (time: string) => {
  setTime(world, `2026-06-15T${time}:00.000Z`);
};

const visitOf = ({ engine }: Van, clientId: string) => addStop(engine, clientId);

it('reconciles a whole day in airplane mode to zero', async () => {
  const company = await world.company({ flags: { enable_check_portfolio: true } });
  const fleet = await createFleet(world, company);
  const water = await company.product();
  const oil = await company.product({ sku: 'HUILE-5L', nameFr: 'Huile 5 L', price: '905.0000' });
  const [regular, shop, passer] = [
    await company.client({ isRegular: true }),
    await company.client({ isRegular: true }),
    await company.client({ isRegular: true }),
  ];
  // An old debt, to be collected on the road.
  const old = ok(
    await company.validate(
      await company.draft('BL', shop.id, [
        { productId: water.id, packagingId: water.packagingId, quantity: '100' },
      ]),
    ),
  );
  const route = ok(
    await company.call(api.deliveryRoutes.create, {
      body: {
        code: 'EST',
        name: 'Alger Est',
        weekdays: [1, 4],
        stops: [regular.id, shop.id],
      },
    }),
  );
  const van = await pair(company, fleet.vehicle);
  const loaded = await loadVan(company, fleet, {
    routeId: route.id,
    float: '5000',
    lines: [
      { productId: water.id, packagingId: water.cartonId, quantity: '20' },
      { productId: oil.id, packagingId: oil.packagingId, quantity: '60' },
    ],
  });
  expect(loaded.status).toBe('LOADED');
  expect(await van.pull()).toBeNull();
  const { engine } = van;

  // From here to the depot gate, nothing reaches the office.
  network.isUp = false;
  at('07:00');
  await startTour(engine, { checks: [], openingCash: '5000', odometer: 48_210 });
  at('07:40');
  const first = await visitOf(van, regular.id);
  await arrive(engine, {
    visitId: first,
    gps: {
      latitude: '36.721400',
      longitude: '3.185200',
      accuracy: '12',
      at: '2026-06-15T07:40:00.000Z',
    },
  });
  const sale = await sell(engine, {
    id: '01950000-0000-7000-8000-000000000101',
    visitId: first,
    lines: [
      { productId: water.id, packagingId: water.cartonId, quantity: '3' },
      { productId: oil.id, packagingId: oil.packagingId, quantity: '7' },
    ],
    payment: { method: 'CASH', handedOver: '17000' },
  });
  expect(sale.number).toBe('BL-V01-2026-000001');
  await leave(engine, { visitId: first });

  at('08:30');
  const second = await visitOf(van, shop.id);
  await sell(engine, {
    id: '01950000-0000-7000-8000-000000000102',
    visitId: second,
    lines: [{ productId: oil.id, packagingId: oil.packagingId, quantity: '12' }],
    payment: null,
  });
  await collect(engine, {
    visitId: second,
    payment: { method: 'CASH', handedOver: '10000' },
  });
  await collect(engine, {
    visitId: second,
    payment: {
      method: 'CHECK',
      amount: '1500',
      check: { number: '0045812', bankName: 'BNA', dueDate: '2026-06-15' },
    },
  });
  await takeBack(engine, {
    visitId: second,
    reason: 'Bidons abîmés',
    lines: [
      { productId: oil.id, packagingId: oil.packagingId, quantity: '2', resalable: false },
      { productId: oil.id, packagingId: oil.packagingId, quantity: '1', resalable: true },
    ],
  });
  at('11:00');
  await spend(engine, { categoryId: fleet.fuel.id, amount: '1200', label: 'Naftal' });
  await sell(engine, {
    id: '01950000-0000-7000-8000-000000000103',
    visitId: await visitOf(van, passer.id),
    lines: [{ productId: water.id, packagingId: water.packagingId, quantity: '30' }],
    payment: { method: 'CASH', handedOver: '4000' },
  });
  at('15:30');
  await closeRight(van);
  expect(ok(await company.call(api.vanTours.get, { params: { id: loaded.id } })).status).toBe(
    'LOADED',
  );

  // Back at the depot, on a network that loses every third answer.
  at('16:00');
  network.isUp = true;
  let calls = 0;
  network.lose = () => (calls += 1) % 3 === 0;
  await sendAll(van);
  network.lose = () => false;
  const { items: vans } = ok(await company.call(api.vehicles.list));
  expect(vans[0]?.device).toMatchObject({ status: 'ACTIVE', quarantine: null });
  expect(van.link().sync).toEqual({ phase: 'IDLE', pending: 0 });

  const returned = ok(await company.call(api.vanTours.get, { params: { id: loaded.id } }));
  const anomalies = ok(await company.call(api.vanAnomalies.list));
  // Goods taken back need a credit note. Nothing else is out of order.
  expect(anomalies.items.map((a) => a.code)).toEqual(['CREDIT_NOTE_DUE']);
  expect(returned).toMatchObject({ status: 'RETURNED', visitsDone: 3 });
  expect(returned.reconciliation?.lines.every((l) => D(l.difference).isZero())).toBe(true);
  expect(
    D(returned.reconciliation?.cash.difference ?? '9')
      .abs()
      .lt(1),
  ).toBe(true);
  expect(returned.visits[0]?.gps).toMatchObject({ latitude: '36.721400', accuracyM: 12 });

  const safeBefore = ok(
    await company.call(api.treasuryAccounts.get, { params: { id: fleet.safe.id } }),
  );
  const done = await reconcile(company, fleet, loaded.id);
  expect(done.status).toBe('RECONCILED');
  expect(await held(company, fleet)).toEqual({ goods: [], cash: '0.0000' });
  const { balance } = ok(
    await company.call(api.treasuryAccounts.get, { params: { id: fleet.vehicle.cashbox.id } }),
  );
  expect(D(balance).abs().lt(1)).toBe(true);
  const safeAfter = ok(
    await company.call(api.treasuryAccounts.get, { params: { id: fleet.safe.id } }),
  );
  expect(D(safeAfter.balance).minus(safeBefore.balance).toFixed()).toBe(
    D(returned.reconciliation?.cash.counted ?? '0').toFixed(),
  );

  const rounding = await company.read((tx) =>
    tx.treasuryTransaction.findMany({
      where: { accountId: fleet.vehicle.cashbox.id, kind: 'CASH_DIFFERENCE' },
    }),
  );
  expect(rounding.map(({ label }) => label)).toEqual(['Arrondi de caisse du 15/06/2026']);

  // What left the depot is what clients kept, plus the two broken cans set aside.
  const [levels, documents] = await company.read(async (tx) => [
    await tx.stockLevel.findMany({ where: { productId: oil.id } }),
    await tx.salesDocument.findMany({
      where: { tourId: loaded.id },
      orderBy: { number: 'asc' },
    }),
  ]);
  const oilLeft = levels.reduce((sum, l) => sum.plus(l.quantityOnHand.toFixed()), D('0'));
  expect(oilLeft.toFixed()).toBe(D('10000').minus(7).minus(12).plus(3).toFixed());
  expect(documents.map((d) => d.number)).toEqual([
    'BL-V01-2026-000001',
    'BL-V01-2026-000002',
    'BL-V01-2026-000003',
  ]);
  // 72 bottles and 7 cans, 12 cans, 30 bottles, each bought at 60 DA.
  expect(documents.map((d) => d.costTotal?.toFixed())).toEqual(['4740', '720', '1800']);
  expect(old.document.number).toMatch(/^BL/);

  // Every hash is recomputed from the rows the office wrote, not from what the phone sent.
  const { reports } = ok(await company.call(api.integrity.verify));
  expect(reports).toHaveLength(2);
  for (const report of reports) expect(report).toMatchObject({ result: 'VALID', findings: [] });
  const [phone] = reports.filter((r) => r.comparedTypes.includes('DAILY_CLOSING'));
  expect(phone?.comparedTypes).toEqual(
    expect.arrayContaining(['SALES_DOCUMENT', 'STOCK_OPERATION', 'TREASURY_TRANSACTION']),
  );
});
