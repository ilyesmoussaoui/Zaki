import { api, EVENTS } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { goods, salesDocument, warehouse } from '../../testing/goods.js';
import { createWorld, ok, type Customer, type World } from '../../testing/world.js';
import { announceExpiringLots } from './use-cases/lots/expiry-alerts.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w?.close());

const TODAY = '2026-06-15';
const enter = (c: Customer, body: Record<string, unknown>) =>
  c.call(api.stockOperations.create, { body: { reason: 'Stock de départ', ...body } });

/** Milk: 30 that expire in September, 20 in July, 10 that expired in May. */
async function dairy(flags: Record<string, boolean> = { block_expired_batches: true }) {
  const modules = { batch_fefo: true };
  const c = await w.customer({ modules, flags });
  const depot = await warehouse(w, c);
  const milk = await goods(c, { sku: 'LAIT', tracksLots: true });
  const piece = milk.packagings.find((k) => k.level === 'BASE')?.id ?? '';
  const receive = (lotNumber: string, quantity: string, expiryDate: string | null, more = {}) =>
    enter(c, {
      type: 'OPENING',
      warehouseId: depot,
      lines: [
        {
          productId: milk.id,
          packagingId: piece,
          quantity,
          unitCost: '100',
          newLot: { lotNumber, expiryDate, ...more },
        },
      ],
    });
  ok(await receive('SEP', '30', '2026-09-30'));
  ok(await receive('JUL', '20', '2026-07-10'));
  ok(await receive('MAI', '10', '2026-05-31'));
  const all = async (query: Record<string, string> = {}) =>
    ok(await c.call(api.lots.list, { query })).items;
  const lot = async (number: string) => {
    const found = (await all({ show: 'all' })).find((row) => row.lotNumber === number);
    if (!found) throw new Error(`No lot ${number}`);
    return found;
  };
  const left = async () =>
    Object.fromEntries((await all()).map((row) => [row.lotNumber, Number(row.onHand)]));
  const names = async (lots: readonly { lotId: string; quantity: string }[]) => {
    const known = await all({ show: 'all' });
    return lots.map(({ lotId, quantity }) => [
      known.find((row) => row.id === lotId)?.lotNumber,
      Number(quantity),
    ]);
  };
  const sell = async (quantities: readonly string[], more: object = {}) => {
    const doc = await salesDocument(
      w,
      c,
      quantities.map(() => milk.id),
    );
    const { lines } = await c.validate((tx, v) =>
      w.inventory.issueSale(tx, v, {
        salesDocumentId: doc.id,
        date: TODAY,
        lines: quantities.map((quantity, i) => ({
          productId: milk.id,
          warehouseId: depot,
          packagingId: null,
          packagingQuantity: null,
          quantity,
          salesLineId: doc.lines[i] ?? '',
          ...more,
        })),
      }),
    );
    return { doc, lines };
  };
  return { c, depot, milk, piece, modules, receive, all, lot, left, names, sell };
}

describe('first expired, first out', () => {
  it('takes the lot that expires first, across the lines of one document', async () => {
    const s = await dairy();
    const { lines } = await s.sell(['15', '10']);
    expect(await s.names(lines[0]?.lots ?? [])).toEqual([['JUL', 15]]);
    expect(await s.names(lines[1]?.lots ?? [])).toEqual([
      ['JUL', 5],
      ['SEP', 5],
    ]);
    expect(await s.left()).toEqual({ MAI: 10, SEP: 25 });
  });

  it('never sells expired goods, and says that they are what is left', async () => {
    const s = await dairy();
    await expect(s.sell(['55'])).rejects.toMatchObject({ code: 'inventory.lots_not_sellable' });
    const may = await s.lot('MAI');
    await expect(s.sell(['1'], { lots: [{ lotId: may.id, quantity: '1' }] })).rejects.toMatchObject(
      { code: 'inventory.lot_expired' },
    );
    const free = await s.c.read((tx) =>
      w.inventory.available(tx, s.c.context(), { warehouseId: s.depot, productIds: [s.milk.id] }),
    );
    expect(Number(free.get(s.milk.id))).toBe(50);
    await s.sell(['50']);
    expect(await s.left()).toEqual({ MAI: 10 });
  });

  it('sells expired goods last when the customer allows it', async () => {
    const s = await dairy({ block_expired_batches: false });
    const { lines } = await s.sell(['55']);
    expect(await s.names(lines[0]?.lots ?? [])).toEqual([
      ['JUL', 20],
      ['SEP', 30],
      ['MAI', 5],
    ]);
  });

  it('may sell on the last day', async () => {
    const s = await dairy();
    ok(await s.receive('JOUR', '4', TODAY));
    const { lines } = await s.sell(['4']);
    expect(await s.names(lines[0]?.lots ?? [])).toEqual([['JOUR', 4]]);
  });

  it('puts a return back in the lots it came from', async () => {
    const s = await dairy();
    const { doc } = await s.sell(['25']);
    const back = await salesDocument(w, s.c, [s.milk.id]);
    const { lines } = await s.c.validate((tx, v) =>
      w.inventory.returnSale(tx, v, {
        salesDocumentId: back.id,
        date: TODAY,
        lines: [
          {
            productId: s.milk.id,
            warehouseId: s.depot,
            packagingId: null,
            packagingQuantity: null,
            quantity: '7',
            salesLineId: back.lines[0] ?? '',
            originalLineId: doc.lines[0] ?? '',
          },
        ],
      }),
    );
    expect(await s.names(lines[0]?.lots ?? [])).toEqual([
      ['SEP', 5],
      ['JUL', 2],
    ]);
  });

  it('writes the oldest goods off first', async () => {
    const s = await dairy();
    const loss = ok(
      await enter(s.c, {
        type: 'LOSS',
        reason: 'Périmé',
        warehouseId: s.depot,
        lines: [{ productId: s.milk.id, packagingId: s.piece, quantity: '12' }],
      }),
    );
    expect(loss.movements.map((m) => [m.lot?.lotNumber, Number(m.quantity)])).toEqual([
      ['MAI', -10],
      ['JUL', -2],
    ]);
  });
});

describe('goods coming in', () => {
  it('needs a lot and a date, or a shelf life to work the date out', async () => {
    const s = await dairy();
    const bare = { productId: s.milk.id, packagingId: s.piece, quantity: '1', unitCost: '100' };
    expect(
      await enter(s.c, { type: 'OPENING', warehouseId: s.depot, lines: [bare] }),
    ).toMatchObject({ code: 'inventory.lot_required' });
    expect(await s.receive('X1', '1', null)).toMatchObject({ code: 'inventory.lot_required' });
    ok(
      await s.c.call(api.products.update, {
        params: { id: s.milk.id },
        body: { version: s.milk.version, shelfLifeDays: 90 },
      }),
    );
    ok(await s.receive('x1', '1', null, { productionDate: '2026-06-01' }));
    expect(await s.lot('X1')).toMatchObject({ expiryDate: '2026-08-30', daysLeft: 76 });
  });

  it('refuses one number with two dates', async () => {
    const s = await dairy();
    expect(await s.receive('SEP', '5', '2026-10-01')).toMatchObject({
      code: 'inventory.lot_date_mismatch',
    });
    ok(await s.receive('SEP', '5', '2026-09-30'));
    expect((await s.left()).SEP).toBe(35);
  });
});

describe('the list of lots', () => {
  it('sorts by date and groups what expires soon', async () => {
    const s = await dairy();
    ok(await s.receive('AOU', '1', '2026-08-01'));
    ok(await s.receive('DEC', '1', '2026-12-01'));
    expect((await s.all()).map((row) => [row.lotNumber, row.alert])).toEqual([
      ['MAI', 'EXPIRED'],
      ['JUL', 'D30'],
      ['AOU', 'D60'],
      ['SEP', null],
      ['DEC', null],
    ]);
    expect((await s.all({ alert: 'D60' })).map((row) => row.lotNumber)).toEqual(['AOU']);
    expect(await s.all({ alert: 'any' })).toHaveLength(3);
    const { alerts } = ok(await s.c.call(api.lots.expiring));
    expect(alerts.map((a) => [a.alert, a.lots, a.value])).toEqual([
      ['EXPIRED', 1, '1000.0000'],
      ['D30', 1, '2000.0000'],
      ['D60', 1, '100.0000'],
      ['D90', 0, '0.0000'],
    ]);
    const pages: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { items: { lotNumber: string }[]; nextCursor: string | null } = ok(
        await s.c.call(api.lots.list, { query: { limit: '2', ...(cursor ? { cursor } : {}) } }),
      );
      pages.push(...page.items.map((row) => row.lotNumber));
      cursor = page.nextCursor;
    } while (cursor);
    expect(pages).toEqual(['MAI', 'JUL', 'AOU', 'SEP', 'DEC']);
  });

  it('hides costs, and what is in other warehouses', async () => {
    const s = await dairy();
    const other = await warehouse(w, s.c, 'SUD');
    const seller = await s.c.person(['inventory.stock.read']);
    expect(ok(await seller.call(api.lots.list)).items[0]?.value).toBeNull();
    ok(
      await s.c.call(api.warehouses.setUserAccess, {
        params: { id: seller.userId },
        body: { items: [{ warehouseId: other, canIssue: true, canReceive: true }] },
      }),
    );
    expect(ok(await seller.call(api.lots.list)).items).toEqual([]);
    const { id } = await s.lot('SEP');
    const block = { params: { id }, body: { status: 'BLOCKED', reason: 'Essai' } };
    expect(await seller.call(api.lots.setStatus, block)).toMatchObject({ status: 403 });
  });

  it('blocks a lot, frees it, and corrects its date', async () => {
    const s = await dairy();
    const { id } = await s.lot('JUL');
    const set = (status: string) =>
      s.c.call(api.lots.setStatus, {
        params: { id },
        body: { status, reason: 'Rappel fabricant' },
      });
    expect(ok(await set('RECALLED'))).toMatchObject({
      status: 'RECALLED',
      statusReason: 'Rappel fabricant',
    });
    const { lines } = await s.sell(['5']);
    expect(await s.names(lines[0]?.lots ?? [])).toEqual([['SEP', 5]]);
    expect(ok(await set('AVAILABLE')).statusReason).toBeNull();
    const fixed = ok(
      await s.c.call(api.lots.update, {
        params: { id },
        body: { expiryDate: '2026-11-10', reason: 'Date mal lue' },
      }),
    );
    expect(fixed).toMatchObject({ expiryDate: '2026-11-10', alert: null });
  });

  it('names every client who still holds a lot', async () => {
    const s = await dairy();
    const { doc } = await s.sell(['20']);
    const back = await salesDocument(w, s.c, [s.milk.id]);
    await s.c.validate((tx, v) =>
      w.inventory.returnSale(tx, v, {
        salesDocumentId: back.id,
        date: TODAY,
        lines: [
          {
            productId: s.milk.id,
            warehouseId: s.depot,
            packagingId: null,
            packagingQuantity: null,
            quantity: '8',
            salesLineId: back.lines[0] ?? '',
            originalLineId: doc.lines[0] ?? '',
          },
        ],
      }),
    );
    await w.t.insert('sales_line_links', {
      id: randomUUID(),
      tenant_id: s.c.tenantId,
      dossier_id: s.c.dossierId,
      source_line_id: doc.lines[0],
      target_line_id: back.lines[0],
      quantity: '8',
    });
    const { id } = await s.lot('JUL');
    const trace = ok(await s.c.call(api.lots.trace, { params: { id } }));
    expect(trace.received).toMatchObject([{ documentType: 'OPENING', quantity: '20.0000' }]);
    expect(trace.delivered).toMatchObject([{ documentId: doc.id, quantity: '12.0000' }]);
  });
});

describe('moving and counting lots', () => {
  it('sends the lots that expire first, one line each', async () => {
    const s = await dairy();
    const to = await warehouse(w, s.c, 'ORAN');
    const slip = ok(
      await s.c.call(api.stockTransfers.create, {
        body: {
          fromWarehouseId: s.depot,
          toWarehouseId: to,
          lines: [{ productId: s.milk.id, packagingId: s.piece, quantity: '25' }],
        },
      }),
    );
    const sent = ok(
      await s.c.call(api.stockTransfers.ship, {
        params: { id: slip.id },
        body: { version: slip.version },
      }),
    );
    expect(sent.lines.map((line) => line.lot?.lotNumber)).toEqual(['JUL', 'SEP']);
    const here = (await s.all({ warehouseId: s.depot })).map((r) => [
      r.lotNumber,
      Number(r.onHand),
    ]);
    expect(here).toEqual([
      ['MAI', 10],
      ['SEP', 25],
    ]);
  });

  it('counts lot by lot, a lot nobody expected included', async () => {
    const s = await dairy();
    const sheet = ok(
      await s.c.call(api.inventoryCounts.create, { body: { warehouseId: s.depot } }),
    );
    const save = async (lot: object, quantity: string) =>
      ok(
        await s.c.call(api.inventoryCounts.saveLines, {
          params: { id: sheet.id },
          body: {
            lines: [
              { productId: s.milk.id, ...lot, counted: [{ packagingId: s.piece, quantity }] },
            ],
          },
        }),
      );
    await save({ lotId: (await s.lot('MAI')).id }, '10');
    await save({ lotId: (await s.lot('JUL')).id }, '18');
    await save({ lotId: (await s.lot('SEP')).id }, '30');
    await save({ newLot: { lotNumber: 'oct', expiryDate: '2026-10-20' } }, '3');
    const now = ok(await s.c.call(api.inventoryCounts.get, { params: { id: sheet.id } }));
    ok(
      await s.c.call(api.inventoryCounts.validate, {
        params: { id: sheet.id },
        body: { version: now.version },
      }),
    );
    expect(await s.left()).toEqual({ MAI: 10, JUL: 18, SEP: 30, OCT: 3 });
  });
});

describe('expiry alerts', () => {
  it('warns once per threshold, and only customers who have the module', async () => {
    const [s, off] = [await dairy(), await dairy()];
    off.modules.batch_fefo = false;
    const run = (day: string, tenantIds = [s.c.tenantId, off.c.tenantId]) =>
      announceExpiringLots(
        w.deps,
        { tenants: async () => tenantIds, snapshots: w.snapshots },
        new Date(`${day}T08:00:00Z`),
      );
    const told = async (c: Customer) =>
      (
        await w.t.sql<{ payload: unknown }>(
          `SELECT payload FROM outbox_events
            WHERE tenant_id = $1 AND event_type = 'inventory.lot.expiring.v1' ORDER BY id`,
          [c.tenantId],
        )
      ).map(({ payload }) => {
        const { lotNumber, alert } = EVENTS['inventory.lot.expiring.v1'].parse(payload);
        return `${lotNumber} ${alert}`;
      });
    await run('2026-06-15');
    await run('2026-06-15');
    expect(await told(s.c)).toEqual(['MAI EXPIRED', 'JUL D30']);
    await run('2026-07-11');
    // September came within 90 days, and July ended.
    expect((await told(s.c)).slice(2)).toEqual(['JUL EXPIRED', 'SEP D90']);
    expect(await told(off.c)).toEqual([]);
  });
});

describe('without the module', () => {
  it('knows no lots, and finds them again when it is back', async () => {
    const s = await dairy();
    const { id } = await s.lot('JUL');
    s.modules.batch_fefo = false;

    expect(await s.c.call(api.lots.list)).toMatchObject({ status: 404 });
    expect(await s.c.call(api.lots.get, { params: { id } })).toMatchObject({ status: 404 });
    const refused = await s.receive('NEUF', '1', '2027-01-01');
    expect(refused).toMatchObject({
      status: 400,
      problem: { fields: [{ path: 'lines.0.newLot', code: 'unrecognized_keys' }] },
    });
    const { items } = ok(await s.c.call(api.stock.movements, { query: { productId: s.milk.id } }));
    expect(items).toHaveLength(3);
    expect(items[0]).not.toHaveProperty('lot');
    const product = ok(await s.c.call(api.products.get, { params: { id: s.milk.id } }));
    expect(product).not.toHaveProperty('tracksLots');

    // Everything may be sold: nothing says that some of it has expired.
    const { lines } = await s.sell(['25']);
    expect(lines[0]?.lots).toEqual([]);

    s.modules.batch_fefo = true;
    // What left without a lot is taken off the lots that expire first.
    expect(await s.left()).toEqual({ JUL: 5, SEP: 30 });
    await s.sell(['35']);
    expect(await s.left()).toEqual({});
  });

  it('gives another customer nothing to see', async () => {
    const [mine, theirs] = [await dairy(), await dairy()];
    const { id } = await theirs.lot('JUL');
    expect(await mine.c.call(api.lots.trace, { params: { id } })).toMatchObject({ status: 404 });
  });
});
