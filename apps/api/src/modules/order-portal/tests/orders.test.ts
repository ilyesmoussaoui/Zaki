import { api, portal } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signalChannel } from '../../../platform/http/index.js';
import { ok, type Company } from '../../../testing/sales-world.js';
import { portalPreflight } from '../index.js';
import { createPortalWorld, type PortalWorld } from './harness.js';

const { portalCatalog, portalOrders, portalAccount, portalSession } = portal;
type Buyer = Awaited<ReturnType<PortalWorld['buyer']>>;
type Goods = { productId: string; packagingId: string; quantity: string };
let w: PortalWorld;
let c: Company;
beforeAll(async () => {
  w = await createPortalWorld();
  c = await w.company();
});
afterAll(() => w?.close());

async function due(buyer: Buyer, lines: readonly Goods[]) {
  const { totals } = ok(await buyer.call(portalOrders.quote, { body: { lines } }));
  return (Number(totals.ttc) + Number(totals.deposits)).toFixed(4);
}
const send = async (buyer: Buyer, lines: readonly Goods[], more: Record<string, unknown> = {}) =>
  buyer.call(portalOrders.place, {
    body: { lines, expectedTotal: await due(buyer, lines), ...more },
  });
const documentOf = async (own: Company, id: string) =>
  ok(await own.call(api.salesDocuments.get, { params: { id } }));

describe('the catalogue of a client', () => {
  it('shows its own prices, in words the stock, and nothing about costs', async () => {
    const own = await w.company();
    const water = await own.product({ nameFr: 'Eau', price: '100.0000', stock: '10' });
    const buyer = await w.buyer(own, (await own.client()).id);
    const answer = await buyer.call(portalCatalog.products);
    const [product] = ok(answer).items;
    expect(product).toMatchObject({ id: water.id, availability: 'AVAILABLE', tvaRate: '19.0000' });
    const carton = product?.packagings.find((p) => p.id === water.cartonId);
    expect(carton?.prices[0]).toMatchObject({ unitHt: '2400.0000', unitTtc: '2856.0000' });
    for (const secret of ['cost', 'pmp', 'margin', 'stock', '60.0000']) {
      expect(answer.bytes.toLowerCase()).not.toContain(secret);
    }
  });

  it('pages by name, finds text, and leaves out what the wholesaler hides or stopped', async () => {
    const own = await w.company();
    const family = async (code: string, parentId?: string) =>
      ok(
        await own.call(api.productFamilies.create, {
          body: { code, nameFr: `Famille ${code}`, ...(parentId ? { parentId } : {}) },
        }),
      ).id;
    const drinks = await family('B');
    const water = await family('BE', drinks);
    const reserved = await family('R');
    const names = ['Cola', 'Bière sans alcool', 'Ananas', 'Datte'];
    for (const nameFr of names) await own.product({ nameFr, familyId: water, stock: '0' });
    await own.product({ nameFr: 'Zeste', stock: '0' });
    await own.product({ nameFr: 'Réservé', familyId: reserved, stock: '0' });
    await own.product({ nameFr: 'Livraison', kind: 'SERVICE' });
    const buyer = await w.buyer(own, (await own.client()).id);
    ok(
      await own.call(api.portalAdmin.saveSettings, {
        body: {
          acceptsOrders: true,
          showsAvailability: false,
          minimumOrderHt: null,
          welcomeFr: null,
          welcomeAr: null,
          hiddenFamilyIds: [reserved],
          version: 0,
        },
      }),
    );
    const list = async (query: Record<string, string>) =>
      ok(await buyer.call(portalCatalog.products, { query }));
    const first = await list({ limit: '3' });
    const second = await list({ limit: '3', cursor: first.nextCursor ?? '' });
    expect([...first.items, ...second.items].map((p) => p.name)).toEqual([
      'Ananas',
      'Bière sans alcool',
      'Cola',
      'Datte',
      'Zeste',
    ]);
    expect(second.nextCursor).toBeNull();
    expect(first.items[0]?.availability).toBeNull();
    expect((await list({ q: 'biere' })).items).toHaveLength(1);
    expect((await list({ q: 'reserve' })).items).toHaveLength(0);
    expect((await list({ familyId: drinks })).items).toHaveLength(4);
    const { items } = ok(await buyer.call(portalCatalog.families));
    expect(items.map((f) => f.id).sort()).toEqual([drinks, water].sort());
  });
});

describe('an order', () => {
  it('is a BC at the price the client saw, and tells the office', async () => {
    const water = await c.product();
    const client = await c.client();
    const buyer = await w.buyer(c, client.id);
    const heard: string[] = [];
    const stop = await w.cache.subscribe(signalChannel(c.tenantId), (type) => heard.push(type));
    const lines = [{ productId: water.id, packagingId: water.cartonId, quantity: '3' }];
    const quote = ok(await buyer.call(portalOrders.quote, { body: { lines } }));
    expect(quote.totals).toMatchObject({ ht: '7200.0000', ttc: '8568.0000' });

    const order = ok(await send(buyer, lines, { note: 'Avant midi', yourReference: 'B-12' }));
    expect(order).toMatchObject({
      state: 'SENT',
      canCancel: true,
      note: 'Avant midi',
      yourReference: 'B-12',
      sentBy: 'Karim Bensaïd',
      totals: quote.totals,
    });
    await w.outbox.drain();
    await stop();
    expect(heard).toEqual(['portal-orders']);

    const document = await documentOf(c, order.id);
    expect(document).toMatchObject({
      type: 'BC',
      status: 'DRAFT',
      channel: 'PORTAL',
      clientId: client.id,
      createdBy: null,
      customerOrderRef: 'B-12',
    });
    expect(document.totals.ttc).toBe(quote.totals.ttc);
    const waiting = ok(await c.call(api.receivedOrders.list, { query: { waiting: 'true' } }));
    expect(waiting.items.find((o) => o.id === order.id)).toMatchObject({
      state: 'WAITING',
      sentBy: 'Karim Bensaïd',
      phone: buyer.phone,
      askedTtc: '8568.0000',
    });
  });

  it('carries promotions and crates exactly as the cart showed them', async () => {
    const water = await c.product({ price: '50.0000' });
    ok(
      await c.call(api.promotions.create, {
        body: {
          code: `P${randomUUID().slice(0, 6)}`,
          nameFr: 'Dix plus un',
          kind: 'FREE_UNITS',
          startsOn: '2026-01-01',
          rules: [
            {
              productId: water.id,
              packagingId: water.cartonId,
              buyQuantity: '10',
              freeQuantity: '1',
              isRepeatable: true,
            },
          ],
        },
      }),
    );
    const crate = ok(
      await c.call(api.returnables.create, {
        body: {
          code: `C${randomUUID().slice(0, 6)}`,
          nameFr: 'Casier',
          depositAmount: '500',
        },
      }),
    );
    await c.read((tx) =>
      tx.productReturnable.create({
        data: {
          tenantId: c.tenantId,
          productPackagingId: water.cartonId,
          returnableId: crate.id,
          quantity: '1',
        },
      }),
    );
    const buyer = await w.buyer(c, (await c.client()).id);
    const lines = [{ productId: water.id, packagingId: water.cartonId, quantity: '20' }];
    const quote = ok(await buyer.call(portalOrders.quote, { body: { lines } }));
    expect(quote.lines[0]?.free).toMatchObject([{ productId: water.id, quantity: '2.0000' }]);
    // Twenty crates bought and two given.
    expect(quote.totals.deposits).toBe('11000.0000');
    const order = ok(await send(buyer, lines));
    expect(order.totals).toEqual(quote.totals);
    expect(order.lines.map((l) => [l.quantity, l.isFree])).toEqual([
      ['20.0000', false],
      ['2.0000', true],
    ]);
    expect(order.lineCount).toBe(1);
    const [product] = ok(
      await buyer.call(portalCatalog.products, { query: { limit: '60' } }),
    ).items.filter((p) => p.id === water.id);
    expect(product?.offers).toMatchObject([{ kind: 'FREE_UNITS', buy: '10.0000', free: '1.0000' }]);
  });

  it('is not sent twice when the network repeats it', async () => {
    const water = await c.product();
    const buyer = await w.buyer(c, (await c.client()).id);
    const lines = [{ productId: water.id, packagingId: water.packagingId, quantity: '5' }];
    const body = { lines, expectedTotal: await due(buyer, lines) };
    const key = randomUUID();
    const answers = await Promise.all(
      [1, 2, 3].map(() => buyer.call(portalOrders.place, { body, key })),
    );
    expect(new Set(answers.map((a) => ok(a).id)).size).toBe(1);
    expect(ok(await buyer.call(portalOrders.list)).items).toHaveLength(1);
    // The key belongs to whoever used it.
    const other = await w.buyer(c, (await c.client()).id);
    const reused = await other.call(portalOrders.place, { body, key });
    expect(reused.problem.code).toBe('request.idempotency_key_reused');
  });

  it('is refused, not repriced, when a price moved meanwhile', async () => {
    const water = await c.product({ price: '100.0000' });
    const buyer = await w.buyer(c, (await c.client()).id);
    const lines = [{ productId: water.id, packagingId: water.packagingId, quantity: '10' }];
    const expectedTotal = await due(buyer, lines);
    await c.setPrice(water.id, water.packagingId, '110.0000');
    const refused = await buyer.call(portalOrders.place, { body: { lines, expectedTotal } });
    expect(refused.problem).toMatchObject({
      code: 'portal.total_changed',
      params: { expected: '1190.0000', actual: '1309.0000' },
    });
    expect(ok(await buyer.call(portalOrders.list)).items).toHaveLength(0);
  });

  it('says which lines cannot be ordered', async () => {
    const water = await c.product();
    const unpriced = await c.product();
    await c.read((tx) => tx.priceListItem.deleteMany({ where: { productId: unpriced.id } }));
    const stopped = await c.product();
    await c.read((tx) =>
      tx.product.updateMany({ where: { id: stopped.id }, data: { status: 'BLOCKED' } }),
    );
    const buyer = await w.buyer(c, (await c.client()).id);
    const lines = [
      { productId: water.id, packagingId: water.packagingId, quantity: '1.5' },
      { productId: unpriced.id, packagingId: unpriced.packagingId, quantity: '1' },
      { productId: stopped.id, packagingId: stopped.packagingId, quantity: '1' },
      { productId: water.id, packagingId: water.cartonId, quantity: '1' },
    ];
    const quote = ok(await buyer.call(portalOrders.quote, { body: { lines } }));
    expect(quote.lines.map((l) => l.problem)).toEqual(['NOT_WHOLE', 'NO_PRICE', null]);
    expect(quote.unknown).toEqual([stopped.id]);
    expect(quote.totals.ht).toBe('2400.0000');
    const refused = await send(buyer, lines);
    expect(refused.problem.code).toBe('portal.lines_unavailable');
    expect(refused.problem.fields).toEqual([
      { path: 'lines.0', code: 'not_whole' },
      { path: 'lines.1', code: 'no_price' },
      { path: 'lines.2', code: 'not_for_sale' },
    ]);
  });

  it('respects the minimum, a closed counter and a blocked client', async () => {
    const own = await w.company();
    const water = await own.product();
    const client = await own.client();
    const buyer = await w.buyer(own, client.id);
    const rules = {
      acceptsOrders: true,
      showsAvailability: true,
      minimumOrderHt: '1000',
      welcomeFr: null,
      welcomeAr: null,
      hiddenFamilyIds: [],
    };
    ok(await own.call(api.portalAdmin.saveSettings, { body: { ...rules, version: 0 } }));
    const line = { productId: water.id, packagingId: water.packagingId };
    const small = [{ ...line, quantity: '9' }];
    const quote = ok(await buyer.call(portalOrders.quote, { body: { lines: small } }));
    expect(quote.missingHt).toBe('100.0000');
    expect((await send(buyer, small)).problem.code).toBe('portal.below_minimum');
    const enough = [{ ...line, quantity: '10' }];
    ok(await send(buyer, enough));

    ok(
      await own.call(api.portalAdmin.saveSettings, {
        body: { ...rules, acceptsOrders: false, version: 1 },
      }),
    );
    expect((await send(buyer, enough)).problem.code).toBe('portal.ordering_closed');
    expect(ok(await buyer.call(portalSession.me)).ordering.state).toBe('CLOSED');
    ok(await own.call(api.portalAdmin.saveSettings, { body: { ...rules, version: 2 } }));

    await own.read((tx) =>
      tx.customerAccount.updateMany({ where: { partnerId: client.id }, data: { isBlocked: true } }),
    );
    expect((await send(buyer, enough)).problem.code).toBe('portal.client_blocked');
    expect(ok(await buyer.call(portalSession.me)).ordering.state).toBe('BLOCKED');
  });
});

describe('the answer of the office', () => {
  it('shows what was confirmed beside what was asked, then what was delivered', async () => {
    const [water, juice] = [await c.product(), await c.product({ nameFr: 'Jus' })];
    const buyer = await w.buyer(c, (await c.client()).id);
    const goods = (p: { id: string; packagingId: string }, quantity: string) => ({
      productId: p.id,
      packagingId: p.packagingId,
      quantity,
    });
    const sent = ok(await send(buyer, [goods(water, '10'), goods(juice, '4')]));
    const draft = await documentOf(c, sent.id);
    const params = { id: sent.id };
    const saved = ok(
      await c.call(api.salesDocuments.save, {
        params,
        body: { version: draft.version, clientId: draft.clientId, lines: [goods(water, '8')] },
      }),
    );
    // Still being worked on: the client sees its own order.
    const during = ok(await buyer.call(portalOrders.get, { params }));
    expect(during).toMatchObject({ state: 'SENT', totals: sent.totals });
    expect(during.lines).toHaveLength(2);

    ok(await c.validate(saved));
    const confirmed = ok(await buyer.call(portalOrders.get, { params }));
    expect(confirmed).toMatchObject({ state: 'CONFIRMED', canCancel: false });
    expect(confirmed.reference).toMatch(/^BC/);
    expect(confirmed.lines).toMatchObject([{ quantity: '8.0000', asked: '10.0000' }]);
    expect(confirmed.removed).toMatchObject([{ productId: juice.id, quantity: '4.0000' }]);
    expect((await buyer.call(portalOrders.cancel, { params })).problem.code).toBe(
      'portal.order_already_handled',
    );

    const delivery = ok(await c.call(api.salesDocuments.convert, { params, body: { to: 'BL' } }));
    ok(await c.validate(delivery));
    const delivered = ok(await buyer.call(portalOrders.get, { params }));
    expect(delivered.state).toBe('DELIVERED');
    expect(delivered.lines[0]?.delivered).toBe('8.0000');
    expect(delivered.deliveries).toHaveLength(1);
    const usual = ok(await buyer.call(portalCatalog.usual));
    expect(usual.items.map((p) => p.id)).toEqual([water.id]);
  });

  it('gives the reason of a refusal, and keeps the order readable', async () => {
    const water = await c.product();
    const buyer = await w.buyer(c, (await c.client()).id);
    const sent = ok(
      await send(buyer, [{ productId: water.id, packagingId: water.packagingId, quantity: '2' }]),
    );
    const { version } = await documentOf(c, sent.id);
    ok(
      await c.call(api.salesDocuments.discard, {
        params: { id: sent.id },
        body: { version, reason: 'Rupture chez le fabricant' },
      }),
    );
    const refused = ok(await buyer.call(portalOrders.get, { params: { id: sent.id } }));
    expect(refused).toMatchObject({
      state: 'REFUSED',
      refusalReason: 'Rupture chez le fabricant',
      lines: [{ quantity: '2.0000' }],
      totals: sent.totals,
    });
  });

  it('leaves room to change one’s mind until then', async () => {
    const own = await w.company();
    const water = await own.product();
    const buyer = await w.buyer(own, (await own.client()).id);
    const sent = ok(
      await send(buyer, [{ productId: water.id, packagingId: water.packagingId, quantity: '2' }]),
    );
    const preflight = () =>
      w.db.withPlatform(async (tx) => {
        await w.db.setTenant(tx, own.tenantId);
        return portalPreflight.run(tx, own.tenantId);
      });
    expect((await preflight()).warnings).toEqual([
      { code: 'preflight.b2b_order_portal.waiting_order', count: 1 },
    ]);
    const params = { id: sent.id };
    const cancelled = ok(await buyer.call(portalOrders.cancel, { params }));
    expect(cancelled).toMatchObject({ state: 'CANCELLED', refusalReason: null, canCancel: false });
    expect(ok(await buyer.call(portalOrders.cancel, { params })).state).toBe('CANCELLED');
    expect(ok(await own.call(api.receivedOrders.count)).waiting).toBe(0);
    expect((await preflight()).warnings).toEqual([]);
    const { items } = ok(await own.call(api.receivedOrders.list));
    expect(items).toMatchObject([{ state: 'CANCELLED', lineCount: 1 }]);
  });
});

describe('the account', () => {
  it('shows debts, invoices and the statement of this client only', async () => {
    const water = await c.product();
    const [mine, theirs] = [await c.client({ creditLimit: '20000' }), await c.client()];
    const buyer = await w.buyer(c, mine.id);
    const line = { productId: water.id, packagingId: water.packagingId };
    const sell = async (clientId: string, quantity: string) => {
      const draft = await c.draft('FACTURE', clientId, [{ ...line, quantity }], {
        paymentTerms: 'ON_CREDIT',
      });
      ok(await c.validate(draft));
      return draft.id;
    };
    const own = await sell(mine.id, '100');
    const other = await sell(theirs.id, '7');
    const typed = await c.draft('BC', mine.id, [{ ...line, quantity: '1' }]);

    const account = ok(await buyer.call(portalAccount.summary));
    expect(account).toMatchObject({
      totalDue: '11900.0000',
      credit: { limit: '20000.0000', available: '8100.0000' },
      open: [{ invoiceId: own, left: '11900.0000' }],
    });
    const { items } = ok(await buyer.call(portalAccount.invoices));
    expect(items).toMatchObject([{ id: own, kind: 'FACTURE', state: 'UNPAID' }]);
    const query = { from: '2026-01-01', to: '2026-06-15' };
    const statement = await buyer.call(portalAccount.statement, { query });
    expect(ok(statement).closingBalance).toBe('11900.0000');
    expect(statement.bytes).not.toContain('"label"');

    const file = await buyer.call(portalAccount.invoiceFile, {
      params: { id: own },
      query: { locale: 'ar' },
    });
    expect([file.status, file.bytes]).toEqual([200, 'ar']);
    const params = { id: other };
    expect((await buyer.call(portalAccount.invoiceFile, { params })).status).toBe(404);
    expect((await buyer.call(portalOrders.get, { params })).status).toBe(404);
    // A draft the office typed is not the client's business yet.
    const draftId = { params: { id: typed.id } };
    expect((await buyer.call(portalOrders.get, draftId)).status).toBe(404);
    expect((await buyer.call(portalOrders.cancel, draftId)).status).toBe(404);

    const big = [{ ...line, quantity: '80' }];
    expect(ok(await buyer.call(portalOrders.quote, { body: { lines: big } })).overCredit).toBe(
      true,
    );
    ok(await send(buyer, big));
  });

  it('keeps two clients, and two customers of Zaki, apart', async () => {
    const water = await c.product();
    const first = await w.buyer(c, (await c.client()).id);
    const second = await w.buyer(c, (await c.client()).id);
    const elsewhere = await w.company();
    const third = await w.buyer(elsewhere, (await elsewhere.client()).id);
    const lines = [{ productId: water.id, packagingId: water.packagingId, quantity: '2' }];
    const { id } = ok(await send(first, lines));
    for (const stranger of [second, third]) {
      expect((await stranger.call(portalOrders.get, { params: { id } })).status).toBe(404);
      expect((await stranger.call(portalOrders.cancel, { params: { id } })).status).toBe(404);
      expect(ok(await stranger.call(portalOrders.list)).items).toEqual([]);
    }
    const quote = ok(await third.call(portalOrders.quote, { body: { lines } }));
    expect(quote).toMatchObject({ lines: [], unknown: [water.id] });
    expect(ok(await first.call(portalOrders.get, { params: { id } })).state).toBe('SENT');
  });
});
