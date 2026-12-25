import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stockOperationSerializer } from './use-cases/chain-serializer.js';
import { stockValueOn } from './index.js';
import { createWorld, ok, type World } from '../../testing/world.js';
import { goods, purchaseDocument, salesDocument, warehouse } from '../../testing/goods.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w?.close());

const DATE = '2026-06-15';

/** A customer with 100 bottles received at 50 DA. */
async function stocked(options: Parameters<World['customer']>[0] = {}) {
  const c = await w.customer(options);
  const depot = await warehouse(w, c);
  const product = await goods(c, { sku: 'EAU' });
  const doc = await purchaseDocument(w, c, [product.id]);
  const receive = (quantity: string, unitCost: string) =>
    c.validate((tx, v) =>
      w.inventory.receivePurchase(tx, v, {
        purchaseDocumentId: doc.id,
        date: DATE,
        lines: [{ ...line(depot, product.id, quantity), purchaseLineId: doc.lines[0]!, unitCost }],
      }),
    );
  await receive('100', '50');
  const sale = await salesDocument(w, c, [product.id]);
  const issue = (quantity: string, more: object = {}, as: object = {}) =>
    c.validate(
      (tx, v) =>
        w.inventory.issueSale(tx, v, {
          salesDocumentId: sale.id,
          date: DATE,
          lines: [{ ...line(depot, product.id, quantity), salesLineId: sale.lines[0]!, ...more }],
        }),
      as,
    );
  const figures = async () => {
    const [row] = await w.t.sql<Record<string, string>>(
      `SELECT c.quantity_on_hand AS q, c.stock_value AS v, c.pmp,
              (SELECT sum(quantity_on_hand) FROM stock_levels l WHERE l.product_id = c.product_id) AS levels,
              (SELECT sum(quantity_reserved) FROM stock_levels l WHERE l.product_id = c.product_id) AS reserved,
              (SELECT sum(quantity) FROM stock_movements m WHERE m.product_id = c.product_id) AS moved,
              (SELECT sum(value) FROM stock_movements m WHERE m.product_id = c.product_id) AS worth
         FROM product_costs c WHERE c.product_id = $1`,
      [product.id],
    );
    if (!row) throw new Error('No cost row');
    // Whatever happened, the balances are the sum of the ledger.
    expect([row.levels, row.moved, row.worth]).toEqual([row.q, row.q, row.v]);
    return { q: row.q, v: row.v, pmp: row.pmp, reserved: row.reserved };
  };
  return { c, depot, product, doc, sale, receive, issue, figures };
}
const line = (warehouseId: string, productId: string, quantity: string) => ({
  warehouseId,
  productId,
  quantity,
  packagingId: null,
  packagingQuantity: null,
});

describe('the stock ledger', () => {
  it('values receipts and issues at the average cost', async () => {
    const s = await stocked();
    await s.receive('50', '62');
    const { lines } = await s.issue('30');
    expect(lines).toEqual([
      { lineId: s.sale.lines[0], unitCost: '54.0000', value: '1620.0000', lots: [] },
    ]);
    expect(await s.figures()).toEqual({
      q: '120.0000',
      v: '6480.0000',
      pmp: '54.0000',
      reserved: '0.0000',
    });
  });

  it('chains every operation, and the verifier rebuilds what was hashed', async () => {
    const s = await stocked();
    const { operationId } = await s.issue('1');
    const [entry] = await w.t.sql<{ canonical_text: string; chain_id: string }>(
      'SELECT canonical_text, chain_id FROM isca_chain_entries WHERE record_id = $1',
      [operationId],
    );
    const rebuilt = await s.c.read((tx) => stockOperationSerializer.payloads(tx, [operationId]));
    expect(JSON.parse(entry!.canonical_text)).toEqual(rebuilt.get(operationId));
    expect(
      await w.t.sql('SELECT * FROM zaki_verify_chain($1, $2)', [s.c.tenantId, entry!.chain_id]),
    ).toEqual([]);
    const [event] = await w.t.sql<{ payload: object }>(
      'SELECT payload FROM outbox_events WHERE aggregate_id = $1',
      [operationId],
    );
    expect(event?.payload).toMatchObject({ operationType: 'SALE_ISSUE', value: '-50.0000' });
  });

  it('has its rows compared by the check that customers can start', async () => {
    const s = await stocked();
    const { reports } = ok(await s.c.call(api.integrity.verify));
    expect(reports).toMatchObject([{ comparedTypes: expect.arrayContaining(['STOCK_OPERATION']) }]);
    expect(reports[0]).toMatchObject({ result: 'VALID' });
  });

  it('refuses to sell what is not there, and changes nothing', async () => {
    const s = await stocked();
    await expect(s.issue('100.5')).rejects.toMatchObject({
      code: 'inventory.insufficient_stock',
      details: {
        params: { sku: 'EAU', warehouse: 'DEPOT', missing: '0.5000', products: 1 },
        fields: [{ path: `products.${s.product.id}`, code: 'insufficient_stock' }],
      },
    });
    expect((await s.figures()).q).toBe('100.0000');
  });

  it('sells below zero when the customer chose to allow it', async () => {
    const s = await stocked({ flags: { allow_negative_stock: true } });
    await s.issue('110');
    expect(await s.figures()).toMatchObject({ q: '-10.0000', v: '-500.0000' });
    await s.receive('30', '60');
    expect(await s.figures()).toMatchObject({ q: '20.0000', v: '1200.0000', pmp: '60.0000' });
  });

  it('gives the last units to one of ten simultaneous sales', async () => {
    const s = await stocked();
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => s.issue('60')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) {
      if (r.status === 'rejected') {
        expect(r.reason).toMatchObject({ code: 'inventory.insufficient_stock' });
      }
    }
    expect((await s.figures()).q).toBe('40.0000');
  });

  it('takes returned goods back at the cost they left with', async () => {
    const s = await stocked();
    await s.issue('40');
    await s.receive('60', '80');
    const back = await salesDocument(w, s.c, [s.product.id]);
    const { lines } = await s.c.validate((tx, v) =>
      w.inventory.returnSale(tx, v, {
        salesDocumentId: back.id,
        date: DATE,
        lines: [
          {
            ...line(s.depot, s.product.id, '10'),
            salesLineId: back.lines[0]!,
            originalLineId: s.sale.lines[0]!,
          },
        ],
      }),
    );
    expect(lines[0]).toMatchObject({ unitCost: '50.0000', value: '500.0000' });
    // 120 units at 65, then 10 at 50.
    expect(await s.figures()).toMatchObject({ q: '130.0000', v: '8300.0000', pmp: '63.8462' });
  });

  it('keeps reserved goods for the order that reserved them', async () => {
    const s = await stocked();
    const order = await salesDocument(w, s.c, [s.product.id], 'BC');
    const reserve = (quantity: string) =>
      s.c.validate((tx, v) =>
        w.inventory.reserve(tx, v, [
          { ...line(s.depot, s.product.id, quantity), salesLineId: order.lines[0]! },
        ]),
      );
    await reserve('70');
    await expect(reserve('31')).rejects.toMatchObject({ code: 'inventory.insufficient_stock' });
    await expect(s.issue('31')).rejects.toMatchObject({ code: 'inventory.insufficient_stock' });

    const free = () =>
      s.c.read((tx) =>
        w.inventory.available(tx, s.c.context(), {
          warehouseId: s.depot,
          productIds: [s.product.id],
        }),
      );
    expect((await free()).get(s.product.id)).toBe('30.0000');

    await s.issue('50', { reservedLineId: order.lines[0] });
    expect(await s.figures()).toMatchObject({ q: '50.0000', reserved: '20.0000' });
    await s.c.validate((tx, v) => w.inventory.release(tx, v, [order.lines[0]!]));
    expect(await s.figures()).toMatchObject({ q: '50.0000', reserved: '0.0000' });
  });

  it('spreads a late cost over what is still in stock', async () => {
    const s = await stocked();
    await s.issue('75');
    const { onSoldGoods } = await s.c.validate((tx, v) =>
      w.inventory.revalue(tx, v, {
        purchaseDocumentId: s.doc.id,
        date: DATE,
        reason: 'Écart de facture',
        lines: [
          { productId: s.product.id, warehouseId: s.depot, quantity: '100', amount: '200.0000' },
        ],
      }),
    );
    expect(onSoldGoods).toBe('150.0000');
    expect(await s.figures()).toMatchObject({ q: '25.0000', v: '1300.0000', pmp: '52.0000' });
  });

  it('follows the lots it is given', async () => {
    const s = await stocked();
    const received = await s.c.validate((tx, v) =>
      w.inventory.receivePurchase(tx, v, {
        purchaseDocumentId: s.doc.id,
        date: DATE,
        lines: [
          {
            ...line(s.depot, s.product.id, '30'),
            purchaseLineId: s.doc.lines[0]!,
            unitCost: '50',
            lots: [
              { number: 'A1', manufacturedOn: null, expiresOn: '2026-09-01', quantity: '20' },
              { number: 'A2', manufacturedOn: null, expiresOn: '2026-10-01', quantity: '10' },
            ],
          },
        ],
      }),
    );
    const [a1, a2] = received.lines[0]!.lots;
    expect([a1?.quantity, a2?.quantity]).toEqual(['20.0000', '10.0000']);
    const out = await s.issue('25', { lots: [{ lotId: a1!.lotId, quantity: '20' }] });
    // Twenty as asked. The other five are taken from the lot that expires next.
    expect(out.lines[0]).toMatchObject({
      value: '1250.0000',
      lots: [a1, { lotId: a2!.lotId, quantity: '5.0000' }],
    });
    // One lot cannot go below zero, even while the product has enough stock.
    await expect(
      s.issue('11', { lots: [{ lotId: a2!.lotId, quantity: '11' }] }),
    ).rejects.toMatchObject({ code: 'inventory.insufficient_stock' });
    expect((await s.figures()).q).toBe('105.0000');
  });

  it('knows the value of the stock at the end of any day', async () => {
    const s = await stocked();
    const on = (day: string) => s.c.read((tx) => stockValueOn(tx, s.c.context(), day));
    expect([await on('2026-06-14'), await on(DATE)]).toEqual(['0.0000', '5000.0000']);
  });

  it('lets nobody use a warehouse they have no right to', async () => {
    const s = await stocked();
    const other = await warehouse(w, s.c, 'SUD');
    const seller = await s.c.person(['inventory.stock.read']);
    const give = (items: object[]) =>
      s.c.call(api.warehouses.setUserAccess, { params: { id: seller.userId }, body: { items } });
    const as = { userId: seller.userId };

    ok(await give([{ warehouseId: other, canIssue: true, canReceive: true }]));
    await expect(s.issue('1', {}, as)).rejects.toMatchObject({ code: 'resource.not_found' });
    ok(await give([{ warehouseId: s.depot, canIssue: false, canReceive: true }]));
    await expect(s.issue('1', {}, as)).rejects.toMatchObject({
      code: 'inventory.warehouse_forbidden',
    });
    ok(await give([{ warehouseId: s.depot, canIssue: true, canReceive: false }]));
    await s.issue('1', {}, as);
  });

  it('never moves the stock of another customer', async () => {
    const [mine, theirs] = [await stocked(), await stocked()];
    await expect(
      mine.c.validate((tx, v) =>
        w.inventory.issueSale(tx, v, {
          salesDocumentId: mine.sale.id,
          date: DATE,
          lines: [
            { ...line(theirs.depot, theirs.product.id, '1'), salesLineId: mine.sale.lines[0]! },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: 'resource.not_found' });
    expect((await theirs.figures()).q).toBe('100.0000');
  });
});
