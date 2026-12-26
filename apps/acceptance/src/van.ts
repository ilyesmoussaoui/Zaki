import { api, type TourDetail, type Vehicle } from '@zaki/contracts';
import { D, toAmount } from '@zaki/fiscal-engine';
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { createCashVan } from '../../api/src/modules/cash-van/index.js';
import { createOwnerBoard } from '../../api/src/modules/reports-exports/index.js';
import { createVanSales } from '../../api/src/modules/sales-wholesale/index.js';
import { createWorld, ok, type Company, type World } from '../../api/src/testing/sales-world.js';
import { closeTour, VanDatabase, type Counts } from '../../mobile-van/src/engine/index.js';
import { createVan, enrolDevice, type Van } from '../../mobile-van/src/van.js';

export { ok };

/** How many calls a phone may still make. `lose` drops answers after the office worked. */
export const network = { isUp: true, lose: (): boolean => false };

/** The office on a real database, and phones that reach it through `fetch`. */
export async function createOffice() {
  const world = await createWorld((p) => [
    createCashVan({
      db: p.db,
      cache: p.cache,
      snapshots: p.snapshots,
      audit: p.audit,
      fiscal: p.fiscal,
      stock: p.vanStock,
      treasury: p.treasury.calls,
      sales: createVanSales(p),
      catalog: p.catalog,
      partners: p.partners,
    }),
    // What the owner reads about the vans. Nothing is sent from here.
    createOwnerBoard({
      ...p,
      messaging: { telegram: null, whatsapp: null, privateAddresses: false },
      signingKey: Buffer.alloc(32, 7),
      log: { info: () => undefined, error: () => undefined },
    }),
  ]);
  let calls = 0;
  const call = async (path: string, init: RequestInit) => {
    const answer = await world.server.inject({
      method: init.method as 'POST',
      url: path,
      headers: init.headers as Record<string, string>,
      payload: init.body as string,
    });
    if (network.lose()) throw new TypeError('Failed to fetch');
    return new Response(answer.body, { status: answer.statusCode });
  };
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (!network.isUp) throw new TypeError('Failed to fetch');
    calls += 1;
    try {
      return await call(path, init);
    } finally {
      calls -= 1;
    }
  });
  return {
    ...world,
    /** Phones send by themselves, so the last call may still be running. */
    async close() {
      network.isUp = false;
      await vi.waitUntil(() => calls === 0, { timeout: 10_000 });
      await world.close();
    },
  };
}

/** The same time for the office and for the phones. */
export function setTime(world: World, now: string): void {
  world.clock.now = new Date(now);
  vi.useFakeTimers({ toFake: ['Date'], now: world.clock.now });
}

/** A company with a driver, a van, a depot safe with cash, and its BL authorisation. */
export async function createFleet(world: World, company: Company) {
  const { tenantId, dossierId } = company;
  await world.t.sql(
    `UPDATE dossiers SET bl_authorization_no = '16/2026/118', bl_authorization_date = '2026-01-04'
      WHERE id = $1`,
    [dossierId],
  );
  const driver = await company.person([]);
  const { id: driverId } = await world.t.insert('sales_reps', {
    tenant_id: tenantId,
    dossier_id: dossierId,
    id: randomUUID(),
    code: 'CH1',
    full_name: 'Karim Haddad',
    user_id: driver.userId,
    is_driver: true,
    id_card_number: '109870123',
  });
  const safe = ok(
    await company.call(api.treasuryAccounts.create, {
      body: { code: 'COFFRE', name: 'Coffre du dépôt', kind: 'CASHBOX', openingBalance: '50000' },
    }),
  );
  const fuel = ok(
    await company.call(api.expenseCategories.create, {
      body: { code: 'CARBURANT', nameFr: 'Carburant', nameAr: 'وقود' },
    }),
  );
  const vehicle = ok(
    await company.call(api.vehicles.create, {
      body: { plate: '00123-124-16', label: 'Hyundai H100', defaultDriverId: driverId },
    }),
  );
  return { driverId: String(driverId), safe, fuel, vehicle };
}
export type Fleet = Awaited<ReturnType<typeof createFleet>>;

let phones = 0;

/** Enrols a new phone on the van, as a driver does it. */
export async function pair(company: Company, vehicle: Vehicle): Promise<Van> {
  const { code } = ok(await company.call(api.vehicles.invite, { params: { id: vehicle.id } }));
  const db = new VanDatabase(`phone-${(phones += 1).toString()}`);
  const refused = await enrolDevice(db, { tenant: company.slug, code, pin: '4821' });
  const identity = await db.identity.get('identity');
  if (refused || !identity) throw new Error(`Not enrolled: ${String(refused)}`);
  return createVan(db, identity);
}

export interface Load {
  readonly lines: readonly {
    readonly productId: string;
    readonly packagingId: string;
    readonly quantity: string;
  }[];
  readonly float?: string;
  readonly routeId?: string;
  readonly tourDate?: string;
}

export async function loadVan(company: Company, fleet: Fleet, load: Load): Promise<TourDetail> {
  const tour = ok(
    await company.call(api.vanTours.create, {
      body: {
        vehicleId: fleet.vehicle.id,
        driverId: fleet.driverId,
        routeId: load.routeId ?? null,
        tourDate: load.tourDate ?? company.context().fiscalDate,
      },
    }),
  );
  return ok(
    await company.call(api.vanTours.load, {
      params: { id: tour.id },
      body: {
        version: tour.version,
        fromWarehouseId: company.depotId,
        lines: load.lines,
        float: load.float ? { fromCashboxId: fleet.safe.id, amount: load.float } : null,
      },
    }),
  );
}

/** Notes and coins for an amount, and the centimes that no coin can pay. */
export function notes(amount: string): { readonly counts: Counts; readonly left: string } {
  let left = D(amount);
  const counts: Record<string, number> = {};
  for (const value of ['2000', '1000', '500', '200', '100', '50', '20', '10', '5', '2', '1']) {
    const n = left.divToInt(value);
    counts[value] = Number(n.toFixed(0));
    left = left.minus(n.times(value));
  }
  return { counts, left: toAmount(left) };
}

/** Sends until nothing is left, on a network that may drop calls. */
export async function sendAll(van: Van): Promise<void> {
  for (let tries = 0; tries < 60; tries += 1) {
    await van.pull();
    const { phase, pending } = van.link().sync;
    if (phase === 'BLOCKED' || (phase === 'IDLE' && pending === 0 && van.link().online)) return;
  }
}

/** Closes the tour with what the phone says the van holds, less the cash the driver lost. */
export async function closeRight({ engine }: Van, lost?: string): Promise<void> {
  const { db } = engine;
  const stock = await db.stock.toArray();
  const state = await db.state.get('device');
  const { counts } = notes(
    D(state?.cash.balance ?? '0')
      .minus(lost ?? '0')
      .toFixed(),
  );
  const checks = (await db.journal.toArray()).filter((j) => j.method === 'CHECK');
  await closeTour(engine, {
    stock: stock.map((s) => ({ key: s.key, counted: s.onHand })),
    counts,
    checks: {
      count: checks.length,
      amount: checks.reduce((sum, j) => sum.plus(j.amount), D('0')).toFixed(),
    },
    odometer: 48_300,
    reason: lost ? 'Billet perdu en route' : '',
  });
}

/** What a cashbox holds, from its movements. */
export async function balance(tx: Tx, accountId: string): Promise<string> {
  const rows = await tx.treasuryTransaction.findMany({ where: { accountId } });
  return rows
    .reduce(
      (total, { direction, amount }) =>
        direction === 'IN' ? total.plus(amount.toFixed()) : total.minus(amount.toFixed()),
      D('0'),
    )
    .toFixed(4);
}
type Tx = Parameters<Parameters<Company['read']>[0]>[0];

export const held = (company: Company, fleet: Fleet) =>
  company.read(async (tx) => ({
    goods: (
      await tx.stockLevel.findMany({ where: { warehouseId: fleet.vehicle.warehouse.id } })
    ).filter((row) => !D(row.quantityOnHand.toFixed()).isZero()),
    cash: await balance(tx, fleet.vehicle.cashbox.id),
  }));

export const reconcile = async (company: Company, fleet: Fleet, id: string) => {
  const { version } = ok(await company.call(api.vanTours.get, { params: { id } }));
  return ok(
    await company.call(api.vanTours.reconcile, {
      params: { id },
      body: { version, toWarehouseId: company.depotId, toCashboxId: fleet.safe.id },
    }),
  );
};
