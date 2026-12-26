import { api } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Company, World } from '../../api/src/testing/sales-world.js';
import { addStop, sell, startTour } from '../../mobile-van/src/engine/index.js';
import {
  closeRight,
  createFleet,
  createOffice,
  loadVan,
  ok,
  pair,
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

async function sectorOf(company: Company, clients: readonly { id: string }[]) {
  const body = { code: 'EST', name: 'Alger Est', weekdays: [1], stops: clients.map((c) => c.id) };
  return ok(await company.call(api.deliveryRoutes.create, { body }));
}
const readiness = async (company: Company, routeId?: string) =>
  ok(await company.call(api.vanTours.readiness, { query: routeId ? { routeId } : {} }));
const plan = async (company: Company, fleet: Fleet, routeId: string) =>
  ok(
    await company.call(api.vanTours.create, {
      body: {
        vehicleId: fleet.vehicle.id,
        driverId: fleet.driverId,
        routeId,
        tourDate: company.context().fiscalDate,
      },
    }),
  );
const withoutAuthorisation = (company: Company) =>
  world.t.sql(
    `UPDATE dossiers SET bl_authorization_no = NULL, bl_authorization_date = NULL WHERE id = $1`,
    [company.dossierId],
  );

it('shows the clients of the sector before the driver leaves and all day long', async () => {
  setTime(world, '2026-06-15T07:00:00.000Z');
  const company = await world.company();
  const fleet = await createFleet(world, company);
  const can = await company.product();
  const clients = [
    await company.client({ isRegular: true }),
    await company.client({ isRegular: true }),
  ];
  const { id: routeId } = await sectorOf(company, clients);
  const expected = {
    visitsDone: 0,
    visitsPlanned: 2,
    visits: clients.map(({ id }, index) => ({
      client: { id },
      position: index + 1,
      outcome: 'PENDING',
    })),
  };
  const planned = await plan(company, fleet, routeId);
  expect(planned).toMatchObject(expected);
  expect(ok(await company.call(api.vanTours.list)).items).toMatchObject([{ visitsPlanned: 2 }]);
  ok(
    await company.call(api.vanTours.cancel, {
      params: { id: planned.id },
      body: { version: planned.version },
    }),
  );

  const van = await pair(company, fleet.vehicle);
  const loaded = await loadVan(company, fleet, {
    routeId,
    lines: [{ productId: can.id, packagingId: can.packagingId, quantity: '10' }],
  });
  expect(loaded).toMatchObject(expected);
  await van.pull();
  await startTour(van.engine, { checks: [], openingCash: '0', odometer: null });
  await sendAll(van);
  const seen = async () => ok(await company.call(api.vanTours.get, { params: { id: loaded.id } }));
  expect(await seen()).toMatchObject({ status: 'OPEN', ...expected });

  const [near, far] = clients;
  if (!near || !far) throw new Error('Two clients');
  await sell(van.engine, {
    id: randomUUID(),
    visitId: await addStop(van.engine, far.id),
    lines: [{ productId: can.id, packagingId: can.packagingId, quantity: '2' }],
    payment: null,
  });
  await sendAll(van);
  expect(await seen()).toMatchObject({
    visitsDone: 1,
    visitsPlanned: 2,
    visits: [
      { client: { id: near.id }, outcome: 'PENDING' },
      { client: { id: far.id }, outcome: 'SALE' },
    ],
  });
  await closeRight(van);
  await sendAll(van);
  expect(await seen()).toMatchObject({
    status: 'RETURNED',
    visitsPlanned: 2,
    visits: [{ outcome: 'SKIPPED' }, { outcome: 'SALE' }],
  });
});

it('names the clients that the phone would refuse, and nobody else', async () => {
  const company = await world.company();
  await createFleet(world, company);
  const [regular, passing, exempt, blocked] = [
    await company.client({ isRegular: true }),
    await company.client({ isRegular: false }),
    await company.client({ isRegular: true }),
    await company.client({ isRegular: true }),
  ];
  await world.t.sql(`UPDATE partners SET tva_exempt = true WHERE id = $1`, [exempt.id]);
  await world.t.sql(`UPDATE customer_accounts SET is_blocked = true WHERE partner_id = $1`, [
    blocked.id,
  ]);
  const { id } = await sectorOf(company, [regular, passing, exempt, blocked]);
  expect(await readiness(company, id)).toMatchObject({
    document: 'BL',
    refused: [
      { clientId: passing.id, reason: 'NOT_REGULAR' },
      { clientId: exempt.id, reason: 'TVA_EXEMPT' },
      { clientId: blocked.id, reason: 'BLOCKED' },
    ],
  });
});

it('keeps a van that could sell nothing at the depot, until its company lets it invoice', async () => {
  setTime(world, '2026-06-15T07:00:00.000Z');
  const company = await world.company();
  const fleet = await createFleet(world, company);
  const can = await company.product();
  const client = await company.client({ isRegular: false });
  const { id: routeId } = await sectorOf(company, [client]);
  const van = await pair(company, fleet.vehicle);
  await withoutAuthorisation(company);
  expect(await readiness(company, routeId)).toMatchObject({ document: null });
  const tour = await plan(company, fleet, routeId);
  const load = () =>
    company.call(api.vanTours.load, {
      params: { id: tour.id },
      body: {
        version: tour.version,
        fromWarehouseId: company.depotId,
        lines: [{ productId: can.id, packagingId: can.packagingId, quantity: '10' }],
      },
    });
  expect((await load()).problem.code).toBe('van.cannot_sell');

  // The choice alone changes nothing: the vendor has to open direct invoicing as well.
  await world.t.sql(`UPDATE dossiers SET van_issue_mode = 'DIRECT_FACTURE' WHERE id = $1`, [
    company.dossierId,
  ]);
  expect((await load()).problem.code).toBe('van.cannot_sell');
  company.grant({ flags: { enable_van_direct_invoicing: true } });
  expect(await readiness(company, routeId)).toEqual({ document: 'FACTURE', refused: [] });
  ok(await load());
  await van.pull();
  await startTour(van.engine, { checks: [], openingCash: '0', odometer: null });
  const sale = await sell(van.engine, {
    id: randomUUID(),
    visitId: await addStop(van.engine, client.id),
    lines: [{ productId: can.id, packagingId: can.packagingId, quantity: '2' }],
    payment: { method: 'CASH', handedOver: '10000' },
  });
  expect(sale.number).toBe('FAC-V01-2026-000001');
  await sendAll(van);
  expect(van.link().sync.phase).toBe('IDLE');
  const sold = ok(await company.call(api.vanTours.get, { params: { id: tour.id } }));
  expect(Number(sold.soldTtc)).toBeGreaterThan(0);
});
