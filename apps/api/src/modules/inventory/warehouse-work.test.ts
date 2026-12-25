import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, ok, type Customer, type World } from '../../testing/trade/world.js';
import { goods, warehouse } from '../../testing/trade/fixtures.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w?.close());

type Product = Awaited<ReturnType<typeof goods>>;
const pack = (product: Product, level: string) => {
  const found = product.packagings.find((k) => k.level === level);
  if (!found) throw new Error(`No ${level} packaging`);
  return found.id;
};
const enter = (c: Customer, body: Record<string, unknown>) =>
  c.call(api.stockOperations.create, { body: { reason: 'Stock de départ', ...body } });

/** Two depots, and 10 cartons of 24 bottles at 1 200 DA a carton in the first. */
async function opened() {
  const c = await w.customer();
  const depot = await warehouse(w, c);
  const shop = await warehouse(w, c, 'ORAN');
  const product = await goods(c);
  const opening = ok(
    await enter(c, {
      type: 'OPENING',
      warehouseId: depot,
      lines: [
        {
          productId: product.id,
          packagingId: pack(product, 'CARTON'),
          quantity: '10',
          unitCost: '1200',
        },
      ],
    }),
  );
  const level = async () => {
    const { items } = ok(await c.call(api.stock.levels, { query: { q: product.sku } }));
    const [row] = items;
    if (!row) throw new Error('No level');
    const at = (id: string) => row.warehouses.find((x) => x.warehouseId === id)?.onHand ?? '0';
    return { ...row, depot: at(depot), shop: at(shop) };
  };
  return { c, depot, shop, product, opening, level, bottle: pack(product, 'BASE') };
}

describe('stock entered by hand', () => {
  it('opens stock by the carton, with its number and its cost', async () => {
    const s = await opened();
    expect(s.opening).toMatchObject({ type: 'OPENING', status: 'VALIDATED' });
    expect(s.opening.number).toBeTruthy();
    expect(await s.level()).toMatchObject({
      onHand: '240.0000',
      pmp: '50.0000',
      stockValue: '12000.0000',
    });
  });

  it('undoes an entry once, and never twice', async () => {
    const s = await opened();
    const reverse = () =>
      s.c.call(api.stockOperations.reverse, {
        params: { id: s.opening.id },
        body: { reason: 'Saisie en double' },
      });
    expect(ok(await reverse())).toMatchObject({ type: 'REVERSAL', reversesId: s.opening.id });
    expect(await s.level()).toMatchObject({ onHand: '0.0000', stockValue: '0.0000' });
    expect(await reverse()).toMatchObject({ status: 409, code: 'inventory.already_reversed' });
  });

  it('records a loss at the average cost and refuses more than there is', async () => {
    const s = await opened();
    const lose = (quantity: string) =>
      enter(s.c, {
        type: 'LOSS',
        reason: 'Casse au dépôt',
        warehouseId: s.depot,
        lines: [{ productId: s.product.id, packagingId: s.bottle, quantity }],
      });
    const loss = ok(await lose('5'));
    expect(loss.movements[0]).toMatchObject({ quantity: '-5.0000', value: '-250.0000' });
    expect(await lose('236')).toMatchObject({ status: 409, code: 'inventory.insufficient_stock' });
    expect((await s.level()).onHand).toBe('235.0000');
  });

  it('hides costs from a storekeeper', async () => {
    const s = await opened();
    const keeper = await s.c.person(['inventory.stock.read']);
    const { items } = ok(
      await keeper.call(api.stock.movements, { query: { productId: s.product.id } }),
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      quantity: '240.0000',
      unitCost: null,
      value: null,
      pmpAfter: null,
    });
  });

  it('lists what is under its minimum', async () => {
    const s = await opened();
    ok(
      await s.c.call(api.stock.setThresholds, {
        params: { id: s.product.id },
        body: { items: [{ warehouseId: s.depot, minQuantity: '300' }] },
      }),
    );
    const low = ok(
      await s.c.call(api.stock.levels, { query: { warehouseId: s.depot, show: 'low' } }),
    );
    expect(low.items.map((row) => row.sku)).toEqual([s.product.sku]);
  });
});

describe('a stock count', () => {
  const count = async (s: Awaited<ReturnType<typeof opened>>, quantity: string) => {
    const sheet = ok(
      await s.c.call(api.inventoryCounts.create, { body: { warehouseId: s.depot } }),
    );
    const saved = ok(
      await s.c.call(api.inventoryCounts.saveLines, {
        params: { id: sheet.id },
        body: {
          lines: [
            {
              productId: s.product.id,
              counted: [
                { packagingId: pack(s.product, 'CARTON'), quantity: '9' },
                { packagingId: s.bottle, quantity },
              ],
            },
          ],
        },
      }),
    );
    return saved;
  };
  const validate = (
    s: Awaited<ReturnType<typeof opened>>,
    sheet: { id: string; version: number },
  ) =>
    s.c.call(api.inventoryCounts.validate, {
      params: { id: sheet.id },
      body: { version: sheet.version },
    });

  it('records the difference, not the total, so a loss during the count survives', async () => {
    const s = await opened();
    const sheet = await count(s, '20');
    expect(sheet).toMatchObject({ status: 'REVIEW', lineCount: 1, countedCount: 1 });
    ok(
      await enter(s.c, {
        type: 'LOSS',
        reason: 'Casse au dépôt',
        warehouseId: s.depot,
        lines: [{ productId: s.product.id, packagingId: s.bottle, quantity: '10' }],
      }),
    );
    const done = ok(await validate(s, sheet));
    expect(done.status).toBe('VALIDATED');
    expect(done.number).toBeTruthy();
    // 240 - 4 found missing - 10 broken since.
    expect((await s.level()).onHand).toBe('226.0000');
    expect(await validate(s, done)).toMatchObject({ code: 'resource.invalid_state' });
  });

  it('is refused while a line is missing in a full count', async () => {
    const s = await opened();
    const sheet = ok(
      await s.c.call(api.inventoryCounts.create, { body: { warehouseId: s.depot } }),
    );
    expect(await validate(s, sheet)).toMatchObject({
      code: 'inventory.count_incomplete',
      problem: { params: { missing: 1 } },
    });
  });

  it('does not tell the person counting what to find', async () => {
    const s = await opened();
    const sheet = await count(s, '20');
    const keeper = await s.c.person(['inventory.stock.read', 'inventory.count.manage']);
    const lines = async (call: Customer['call']) =>
      ok(await call(api.inventoryCounts.lines, { params: { id: sheet.id } })).items[0];
    expect(await lines(keeper.call)).toMatchObject({
      countedQuantity: '236.0000',
      expectedQuantity: null,
      difference: null,
    });
    expect(await lines(s.c.call)).toMatchObject({
      expectedQuantity: '240.0000',
      difference: '-4.0000',
      differenceValue: '-200.0000',
    });
  });
});

describe('a transfer', () => {
  const draft = async (s: Awaited<ReturnType<typeof opened>>, quantity = '4') =>
    ok(
      await s.c.call(api.stockTransfers.create, {
        body: {
          fromWarehouseId: s.depot,
          toWarehouseId: s.shop,
          lines: [{ productId: s.product.id, packagingId: pack(s.product, 'CARTON'), quantity }],
        },
      }),
    );
  type Transfer = Awaited<ReturnType<typeof draft>>;
  const ship = (c: Pick<Customer, 'call'>, t: Transfer, key?: string) =>
    c.call(api.stockTransfers.ship, {
      params: { id: t.id },
      body: { version: t.version },
      ...(key ? { key } : {}),
    });
  const receive = (
    c: Pick<Customer, 'call'>,
    t: Transfer,
    quantity: string,
    more: { close?: boolean; discrepancyReason?: string } = {},
  ) => {
    const { close = false, ...line } = more;
    return c.call(api.stockTransfers.receive, {
      params: { id: t.id },
      body: { version: t.version, close, lines: [{ lineId: t.lines[0]?.id, quantity, ...line }] },
    });
  };

  it('keeps goods on the road out of both depots, at an unchanged cost', async () => {
    const s = await opened();
    const sent = ok(await ship(s.c, await draft(s)));
    expect(sent).toMatchObject({ status: 'IN_TRANSIT' });
    expect(sent.number).toBeTruthy();
    expect(await s.level()).toMatchObject({
      depot: '144.0000',
      shop: '0',
      onHand: '144.0000',
      inTransit: '96.0000',
      stockValue: '12000.0000',
    });

    const part = ok(await receive(s.c, sent, '40'));
    expect(part.status).toBe('PARTIALLY_RECEIVED');
    const done = ok(await receive(s.c, part, '56'));
    expect(done).toMatchObject({ status: 'RECEIVED', lines: [{ receivedQuantity: '96.0000' }] });
    expect(await s.level()).toMatchObject({
      depot: '144.0000',
      shop: '96.0000',
      pmp: '50.0000',
      stockValue: '12000.0000',
    });
  });

  it('writes off what never arrived, with a reason', async () => {
    const s = await opened();
    const sent = ok(await ship(s.c, await draft(s)));
    expect(await receive(s.c, sent, '97')).toMatchObject({ status: 400 });
    expect(await receive(s.c, sent, '90', { close: true })).toMatchObject({ status: 400 });
    const closed = ok(
      await receive(s.c, sent, '90', { close: true, discrepancyReason: 'Un pack volé' }),
    );
    expect(closed.status).toBe('RECEIVED');
    expect(await s.level()).toMatchObject({
      depot: '144.0000',
      shop: '90.0000',
      onHand: '234.0000',
      stockValue: '11700.0000',
    });
  });

  it('ships once, however often the button is pressed', async () => {
    const s = await opened();
    const t = await draft(s);
    const answers = await Promise.all([ship(s.c, t), ship(s.c, t), ship(s.c, t)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409]);
    expect((await s.level()).depot).toBe('144.0000');
  });

  it('never sends the same goods to two places at once', async () => {
    const s = await opened();
    const drafts = await Promise.all([draft(s, '6'), draft(s, '6')]);
    const answers = await Promise.all(drafts.map((t) => ship(s.c, t)));
    expect(answers.map((a) => a.code).sort()).toEqual(['inventory.insufficient_stock', undefined]);
    expect((await s.level()).depot).toBe('96.0000');
  });

  it('is received only by someone allowed in the depot of arrival', async () => {
    const s = await opened();
    const keeper = await s.c.person(['inventory.stock.read', 'inventory.transfer.manage']);
    ok(
      await s.c.call(api.warehouses.setUserAccess, {
        params: { id: keeper.userId },
        body: {
          items: [
            { warehouseId: s.depot, canIssue: true, canReceive: true },
            { warehouseId: s.shop, canIssue: false, canReceive: false },
          ],
        },
      }),
    );
    const sent = ok(await ship(keeper, await draft(s)));
    expect(await receive(keeper, sent, '96')).toMatchObject({
      status: 403,
      code: 'inventory.warehouse_forbidden',
    });
  });

  it('is out of reach of another customer, and absent without the module', async () => {
    const s = await opened();
    const t = await draft(s);
    const stranger = await w.customer();
    const get = (c: Customer) => c.call(api.stockTransfers.get, { params: { id: t.id } });
    expect((await get(stranger)).status).toBe(404);
    w.rights.set(s.c.tenantId, { modules: { multi_warehouse: false } });
    expect((await get(s.c)).status).toBe(404);
  });
});
