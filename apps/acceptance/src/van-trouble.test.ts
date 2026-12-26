import { api, type Endpoint } from '@zaki/contracts';
import { D } from '@zaki/fiscal-engine';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Company, World } from '../../api/src/testing/sales-world.js';
import { addStop, sell, startTour } from '../../mobile-van/src/engine/index.js';
import type { Van } from '../../mobile-van/src/van.js';
import {
  balance,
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
  type Fleet,
} from './van.js';

let world: World;
beforeAll(async () => {
  world = await createOffice();
});
afterAll(async () => {
  await world.close();
});
afterEach(() => {
  network.isUp = true;
});

/** A van with 100 cans on board, on the road, and one client. */
async function onTheRoad(isOnline = true) {
  setTime(world, '2026-06-15T07:00:00.000Z');
  const company = await world.company();
  const fleet = await createFleet(world, company);
  const can = await company.product();
  const client = await company.client({ isRegular: true });
  const van = await pair(company, fleet.vehicle);
  const tour = await load(company, fleet, can);
  await van.pull();
  network.isUp = isOnline;
  await startTour(van.engine, { checks: [], openingCash: '2000', odometer: null });
  return { company, fleet, can, client, van, tour };
}
const load = (company: Company, fleet: Fleet, can: { id: string; packagingId: string }) =>
  loadVan(company, fleet, {
    float: '2000',
    lines: [{ productId: can.id, packagingId: can.packagingId, quantity: '100' }],
  });
type Road = Awaited<ReturnType<typeof onTheRoad>>;

const sellCans = async ({ can, client }: Road, van: Van, quantity: string) =>
  sell(van.engine, {
    id: randomUUID(),
    visitId: await addStop(van.engine, client.id),
    lines: [{ productId: can.id, packagingId: can.packagingId, quantity }],
    payment: { method: 'CASH', handedOver: '100000' },
  });
const tourOf = async ({ company }: Road, id: string) =>
  ok(await company.call(api.vanTours.get, { params: { id } }));
const deviceOf = async ({ company }: Road) =>
  ok(await company.call(api.vehicles.list)).items[0]?.device;
const codes = async ({ company }: Road) =>
  ok(await company.call(api.vanAnomalies.list)).items.map((a) => a.code);

it('never charges again in the office a BL paid on the road', async () => {
  const road = await onTheRoad();
  const { company, client, van } = road;
  await sellCans(road, van, '10');
  await sellCans(road, van, '5');
  await sendAll(van);
  const { items } = ok(await company.call(api.salesDocuments.list, { query: { type: 'BL' } }));
  expect(items).toHaveLength(2);
  const money = () =>
    company.read((tx) =>
      tx.payment.findMany({ where: { dossierId: company.dossierId, direction: 'IN' } }),
    );
  const before = await money();
  expect(before).toHaveLength(2);
  for (const { id, owedAmount } of items) {
    const draft = ok(
      await company.call(api.salesDocuments.convert, { params: { id }, body: { to: 'FACTURE' } }),
    );
    expect(draft.prepayments).toMatchObject([{ amount: owedAmount }]);
    const { document, receipts } = ok(await company.validate(draft));
    expect(receipts).toEqual([]);
    expect(document).toMatchObject({
      settlementStatus: 'PAID',
      settledAmount: owedAmount,
      totals: { stampDuty: '0.0000' },
    });
  }
  expect(await money()).toHaveLength(2);
  expect(ok(await company.call(api.clients.exposure, { params: { id: client.id } }))).toMatchObject(
    { balance: '0.0000', total: '0.0000' },
  );
});

it('stops a phone whose records were changed, and takes them once they are right again', async () => {
  const road = await onTheRoad();
  const { company, fleet, van, tour } = road;
  await sendAll(van);
  network.isUp = false;
  await sellCans(road, van, '10');
  await sellCans(road, van, '5');

  // The phone tries by itself after each sale. Let that attempt end before touching its storage.
  await vi.waitUntil(() => van.link().sync.phase === 'WAITING');
  const { db } = van.engine;
  const row = (await db.outbox.toArray()).find((o) => o.envelope.type === 'van.sale.v1');
  if (!row) throw new Error('No sale to change');
  const forged = structuredClone(row);
  (forged.envelope.payload as { document: { totalTtc: string } }).document.totalTtc = '1.0000';
  await db.outbox.put({ ...forged, signatures: null });
  network.isUp = true;
  await sendAll(van);
  expect(van.link().sync).toMatchObject({ phase: 'BLOCKED', reason: 'QUARANTINED' });
  expect(await deviceOf(road)).toMatchObject({
    status: 'QUARANTINED',
    quarantine: { reason: 'RECORD_CONTENT_MISMATCH' },
  });
  expect((await tourOf(road, tour.id)).soldTtc).toBe('0.0000');

  // The driver goes on working. The office looks at it and lets the phone try again.
  await sellCans(road, van, '1');
  await db.outbox.put({ ...row, signatures: null });
  ok(
    await company.call(api.vehicles.retryDevice, {
      params: { id: fleet.vehicle.id },
      body: { reason: 'Vérifié avec le chauffeur' },
    }),
  );
  await sendAll(van);
  expect(await deviceOf(road)).toMatchObject({ status: 'ACTIVE', quarantine: null });
  await closeRight(van);
  await sendAll(van);
  expect((await reconcile(company, fleet, tour.id)).status).toBe('RECONCILED');
  expect(await held(company, fleet)).toEqual({ goods: [], cash: '0.0000' });
});

it('keeps what a van sold although the module was switched off on the way', async () => {
  const road = await onTheRoad();
  const { company, van, tour, fleet } = road;
  await sendAll(van);
  network.isUp = false;
  await sellCans(road, van, '10');
  await closeRight(van);

  company.grant({ modules: { cash_van_dsd: false } });
  network.isUp = true;
  expect(await van.pull()).toBe('resource.not_found');
  expect(van.link().sync).toEqual({ phase: 'IDLE', pending: 0 });
  expect((await company.call(api.vanTours.get, { params: { id: tour.id } })).status).toBe(404);

  company.grant({});
  expect(await tourOf(road, tour.id)).toMatchObject({ status: 'RETURNED', visitsDone: 1 });
  expect((await reconcile(company, fleet, tour.id)).status).toBe('RECONCILED');
});

it('closes the tour of a lost phone from the count, and gives the van another phone', async () => {
  const road = await onTheRoad();
  const { company, fleet, van, tour } = road;
  await sellCans(road, van, '10');
  await sendAll(van);
  network.isUp = false;
  // Never seen by the office.
  await sellCans(road, van, '5');

  const params = { id: fleet.vehicle.id };
  const withdraw = (acceptsLoss: boolean) =>
    company.call(api.vehicles.withdrawDevice, {
      params,
      body: { reason: 'Téléphone volé', acceptsLoss },
    });
  expect((await withdraw(false)).problem.code).toBe('van.device_has_open_tour');
  ok(await withdraw(true));
  network.isUp = true;
  await sendAll(van);
  expect(van.link().sync).toMatchObject({ phase: 'BLOCKED', reason: 'REVOKED' });

  const { version } = await tourOf(road, tour.id);
  const body = { version, toWarehouseId: company.depotId, toCashboxId: fleet.safe.id };
  const refused = await company.call(api.vanTours.reconcile, { params: { id: tour.id }, body });
  expect(refused.problem.fields).toMatchObject([{ path: 'counted' }]);
  const done = ok(
    await company.call(api.vanTours.reconcile, {
      params: { id: tour.id },
      body: {
        ...body,
        counted: {
          lines: [{ productId: road.can.id, quantity: '85' }],
          cash: '3000',
          checks: '0',
        },
        comment: 'Téléphone volé à Rouiba',
      },
    }),
  );
  expect(done.reconciliation?.lines).toMatchObject([
    { loaded: '100.0000', sold: '10.0000', expected: '90.0000', difference: '-5.0000' },
  ]);
  expect(await held(company, fleet)).toEqual({ goods: [], cash: '0.0000' });

  const next = await pair(company, fleet.vehicle);
  await load(company, fleet, road.can);
  await next.pull();
  await startTour(next.engine, { checks: [], openingCash: '2000', odometer: null });
  expect((await sellCans(road, next, '1')).number).toBe('BL-V01B-2026-000001');
  await sendAll(next);
  expect(next.link().sync.phase).toBe('IDLE');
});

it('takes more cash than the office knew of, from a phone lost on the road', async () => {
  const road = await onTheRoad();
  const { company, fleet, van, tour } = road;
  await sellCans(road, van, '10');
  await sendAll(van);
  network.isUp = false;
  await sellCans(road, van, '5');
  const { cash } = await held(company, fleet);
  const counted = D(cash).plus('600.16').toFixed(4);
  ok(
    await company.call(api.vehicles.withdrawDevice, {
      params: { id: fleet.vehicle.id },
      body: { reason: 'Téléphone volé', acceptsLoss: true },
    }),
  );
  const { version } = await tourOf(road, tour.id);
  const silent = await company.call(api.vanTours.reconcile, {
    params: { id: tour.id },
    body: {
      ...{ version, toWarehouseId: company.depotId, toCashboxId: fleet.safe.id },
      counted: { lines: [], cash: counted, checks: '0' },
    },
  });
  expect(silent.problem.fields).toMatchObject([{ path: 'comment', code: 'required' }]);
  const done = ok(
    await company.call(api.vanTours.reconcile, {
      params: { id: tour.id },
      body: {
        version,
        toWarehouseId: company.depotId,
        toCashboxId: fleet.safe.id,
        counted: {
          lines: [{ productId: road.can.id, quantity: '85' }],
          cash: counted,
          checks: '0',
        },
        comment: 'Ventes que le téléphone n’a pas envoyées',
      },
    }),
  );
  expect(done.reconciliation?.cash).toEqual({ expected: cash, counted, difference: '600.1600' });
  expect(await held(company, fleet)).toEqual({ goods: [], cash: '0.0000' });
  const safe = await company.read((tx) => balance(tx, fleet.safe.id));
  // The float of 2000 had left the safe, which held 50 000.
  expect(safe).toBe(D('48000').plus(counted).toFixed(4));
});

it('counts the cash of a van again after its driver closed the day', async () => {
  const road = await onTheRoad();
  const { company, fleet, van, tour } = road;
  await sellCans(road, van, '10');
  await closeRight(van, '500');
  await sendAll(van);
  const { cash } = await held(company, fleet);
  const counted = D(cash).plus('500').toFixed(4);
  const { version } = await tourOf(road, tour.id);
  ok(
    await company.call(api.vanTours.reconcile, {
      params: { id: tour.id },
      body: {
        version,
        toWarehouseId: company.depotId,
        toCashboxId: fleet.safe.id,
        counted: {
          lines: [{ productId: road.can.id, quantity: '90' }],
          cash: counted,
          checks: '0',
        },
        comment: 'Billet retrouvé sous le siège',
      },
    }),
  );
  expect(await held(company, fleet)).toEqual({ goods: [], cash: '0.0000' });
  expect(await company.read((tx) => balance(tx, fleet.safe.id))).toBe(
    D('48000').plus(counted).toFixed(4),
  );
});

it('hands a loaded tour to the phone that replaces a lost one before departure', async () => {
  setTime(world, '2026-06-15T07:00:00.000Z');
  const company = await world.company();
  const fleet = await createFleet(world, company);
  const can = await company.product();
  const client = await company.client({ isRegular: true });
  const lost = await pair(company, fleet.vehicle);
  const tour = await load(company, fleet, can);
  await lost.pull();
  ok(
    await company.call(api.vehicles.withdrawDevice, {
      params: { id: fleet.vehicle.id },
      body: { reason: 'Téléphone perdu au dépôt', acceptsLoss: true },
    }),
  );
  expect(await lost.pull()).toBe('device.revoked');
  expect(lost.link().sync).toMatchObject({ phase: 'BLOCKED', reason: 'REVOKED' });
  const van = await pair(company, fleet.vehicle);
  await van.pull();
  await startTour(van.engine, { checks: [], openingCash: '2000', odometer: null });
  const road = { company, fleet, can, client, van, tour };
  expect((await sellCans(road, van, '10')).number).toBe('BL-V01B-2026-000001');
  // The lost phone turns up again and leaves on the same tour: the office takes nothing from it.
  await startTour(lost.engine, { checks: [], openingCash: '2000', odometer: null });
  await sendAll(lost);
  expect(lost.link().sync).toMatchObject({ phase: 'BLOCKED', reason: 'REVOKED' });
  await closeRight(van);
  await sendAll(van);
  expect((await reconcile(company, fleet, tour.id)).status).toBe('RECONCILED');
  expect(await held(company, fleet)).toEqual({ goods: [], cash: '0.0000' });
  expect(await codes(road)).toEqual([]);
});

it('takes back a loaded tour, and still accepts it when the van had already left', async () => {
  const road = await onTheRoad(false);
  const { company, fleet, van, tour } = road;
  const cancelled = ok(
    await company.call(api.vanTours.cancel, {
      params: { id: tour.id },
      body: { version: tour.version, toCashboxId: fleet.safe.id },
    }),
  );
  expect(cancelled.status).toBe('CANCELLED');
  expect(await held(company, fleet)).toEqual({ goods: [], cash: '0.0000' });

  await sellCans(road, van, '10');
  network.isUp = true;
  await sendAll(van);
  expect(await deviceOf(road)).toMatchObject({ status: 'ACTIVE' });
  expect(await codes(road)).toEqual(
    expect.arrayContaining(['STARTED_AFTER_CANCEL', 'van_stock_negative']),
  );
});

it('announces cash missing from a van like that of any other cashbox', async () => {
  const { van, company, fleet } = await onTheRoad();
  await closeRight(van, '500');
  await sendAll(van);
  const events = await world.t.sql<{ payload: Record<string, unknown> }>(
    `SELECT payload FROM outbox_events
      WHERE tenant_id = $1 AND event_type = 'treasury.day.closed.v1'`,
    [company.tenantId],
  );
  expect(events.map((e) => e.payload)).toMatchObject([
    { accountId: fleet.vehicle.cashbox.id, difference: '-500.0000', isRounding: false },
  ]);
});

it('closes the cash of every tour on the day it was driven', async () => {
  const road = await onTheRoad();
  const { company, fleet, van, tour } = road;
  const drive = async (id: string, quantity: string) => {
    await sellCans(road, van, quantity);
    await closeRight(van);
    await sendAll(van);
    expect((await reconcile(company, fleet, id)).status).toBe('RECONCILED');
  };
  const leaveAgain = async (at: string) => {
    setTime(world, at);
    const next = await load(company, fleet, road.can);
    await van.pull();
    await startTour(van.engine, { checks: [], openingCash: next.openingCash, odometer: null });
    return next.id;
  };
  await drive(tour.id, '10');
  await drive(await leaveAgain('2026-06-15T11:00:00.000Z'), '20');
  await drive(await leaveAgain('2026-06-15T14:00:00.000Z'), '30');

  const accountId = fleet.vehicle.cashbox.id;
  // Emptied by the office: the owner's evening summary must not wait for this van.
  const boxOf = async () =>
    ok(await company.call(api.ownerDashboard.get)).closings.find((c) => c.accountId === accountId);
  expect(await boxOf()).toMatchObject({ state: 'CLOSED', since: null, difference: '0.0000' });

  await drive(await leaveAgain('2026-06-16T07:00:00.000Z'), '5');
  const { closings, days } = await company.read(async (tx) => ({
    closings: await tx.dailyClosing.findMany({ where: { accountId }, orderBy: { zNumber: 'asc' } }),
    days: await tx.treasuryTransaction.findMany({
      where: { accountId },
    }),
  }));
  const day = (date: Date) => date.toISOString().slice(0, 10);
  expect(closings.map((z) => [Number(z.zNumber), day(z.coversFrom), day(z.businessDate)])).toEqual([
    [1, '2026-06-15', '2026-06-15'],
    [2, '2026-06-15', '2026-06-15'],
    [3, '2026-06-15', '2026-06-15'],
    [4, '2026-06-16', '2026-06-16'],
  ]);
  expect(new Set(days.map((m) => day(m.transactionDate)))).toEqual(
    new Set(['2026-06-15', '2026-06-16']),
  );
  setTime(world, '2026-06-18T07:00:00.000Z');
  const { items } = ok(await company.call(api.treasuryAccounts.list));
  expect(items.find((a) => a.id === accountId)).toMatchObject({
    balance: '0.0000',
    overdueClosing: null,
  });

  expect(await deviceOf(road)).toMatchObject({ status: 'ACTIVE', quarantine: null });
  expect(van.link().sync).toEqual({ phase: 'IDLE', pending: 0 });
  expect(await codes(road)).toEqual([]);
  const { reports } = ok(await company.call(api.integrity.verify));
  expect(new Set(reports.map((r) => r.result))).toEqual(new Set(['VALID']));
});

it('sells the lot that expires first, and counts each lot by itself', async () => {
  setTime(world, '2026-06-15T07:00:00.000Z');
  const company = await world.company({ flags: {}, modules: { batch_fefo: true } });
  const fleet = await createFleet(world, company);
  const lot = (number: string, expiresOn: string, quantity: string) => ({
    ...{ number, expiresOn, quantity },
    manufacturedOn: null,
  });
  const can = await company.product({
    tracksLots: true,
    stock: '90',
    lots: [lot('TARD', '2027-05-01', '60'), lot('TOT', '2026-09-01', '30')],
  });
  const client = await company.client({ isRegular: true });
  const van = await pair(company, fleet.vehicle);
  const tour = await loadVan(company, fleet, {
    float: '2000',
    lines: [{ productId: can.id, packagingId: can.packagingId, quantity: '50' }],
  });
  await van.pull();
  network.isUp = false;
  await startTour(van.engine, { checks: [], openingCash: '2000', odometer: null });
  const road = { company, fleet, can, client, van, tour };
  await sellCans(road, van, '35');
  const left = await van.engine.db.stock.toArray();
  expect(Object.fromEntries(left.map((s) => [s.lotNumber, s.onHand]))).toEqual({
    TOT: '0.0000',
    TARD: '15.0000',
  });
  await closeRight(van);
  network.isUp = true;
  await sendAll(van);
  expect(await deviceOf(road)).toMatchObject({ status: 'ACTIVE', quarantine: null });
  expect(await codes(road)).toEqual([]);
  expect((await tourOf(road, tour.id)).reconciliation?.lines).toHaveLength(2);
  expect((await reconcile(company, fleet, tour.id)).status).toBe('RECONCILED');
  expect(await held(company, fleet)).toEqual({ goods: [], cash: '0.0000' });
});

it('takes two vans of one company that come back at the same moment', async () => {
  const road = await onTheRoad();
  const { company, fleet, van } = road;
  const vehicle = ok(await company.call(api.vehicles.create, { body: { plate: '00456-119-16' } }));
  const other = { ...fleet, vehicle };
  const second = await pair(company, vehicle);
  await load(company, other, road.can);
  await second.pull();
  network.isUp = false;
  await startTour(second.engine, { checks: [], openingCash: '2000', odometer: null });
  for (const quantity of ['1', '2', '3', '4']) {
    await sellCans(road, van, quantity);
    await sellCans(road, second, quantity);
  }
  await Promise.all([closeRight(van), closeRight(second)]);
  network.isUp = true;
  await Promise.all([sendAll(van), sendAll(second)]);
  for (const { sync } of [van.link(), second.link()]) {
    expect(sync).toEqual({ phase: 'IDLE', pending: 0 });
  }
  const { reports } = ok(await company.call(api.integrity.verify));
  expect(reports.map((r) => r.result)).toEqual(['VALID', 'VALID', 'VALID']);
});

describe('who may do what', () => {
  const office: Endpoint[] = [
    ...Object.values(api.vehicles),
    ...Object.values(api.vanDrivers),
    ...Object.values(api.deliveryRoutes),
    ...Object.values(api.vanTours),
    ...Object.values(api.vanAnomalies),
  ];
  const input = (e: Endpoint) => ({
    params: { id: randomUUID() },
    ...(e.method === 'GET' ? {} : { body: {} }),
  });

  it('refuses every office call without its permission', async () => {
    const company = await world.company();
    const nobody = await company.person([]);
    for (const e of office) {
      expect([e.id, (await nobody.call(e, input(e))).status]).toEqual([e.id, 403]);
    }
  });

  it('does not exist when the module is off, and returns with its data', async () => {
    const company = await world.company();
    const { vehicle } = await createFleet(world, company);
    company.grant({ modules: { cash_van_dsd: false } });
    for (const e of office) {
      expect([e.id, (await company.call(e, input(e))).status]).toEqual([e.id, 404]);
    }
    company.grant({});
    expect(ok(await company.call(api.vehicles.list)).items).toMatchObject([{ id: vehicle.id }]);
  });

  it('never shows costs to someone who may not see them', async () => {
    const road = await onTheRoad();
    await closeRight(road.van);
    await sendAll(road.van);
    const depot = await road.company.person(['van.tour.read']);
    const { reconciliation } = ok(
      await depot.call(api.vanTours.get, { params: { id: road.tour.id } }),
    );
    expect(D(reconciliation?.cash.difference ?? '9').isZero()).toBe(true);
    expect(reconciliation).not.toHaveProperty('stockDifferenceValue');
  });

  it('gives a phone nothing about another company', async () => {
    const road = await onTheRoad();
    const stranger = await onTheRoad();
    const mine = await road.van.engine.db.section('clients');
    expect(mine?.map((c) => c.id)).toEqual([road.client.id]);
    expect(
      (await road.company.call(api.vanTours.get, { params: { id: stranger.tour.id } })).status,
    ).toBe(404);
  });
});
