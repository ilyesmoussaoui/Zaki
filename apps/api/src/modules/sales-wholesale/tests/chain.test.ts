import { api } from '@zaki/contracts';
import { canonicalize, sha256Hex } from '@zaki/fiscal-engine';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { salesDocumentSerializer } from '../index.js';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';

let w: World;
let c: Company;
beforeAll(async () => {
  w = await createWorld();
  c = await w.company();
});
afterAll(() => w.close());

const stockOf = async (company: Company, productId: string) => {
  const found = await company.read((tx) =>
    w.inventory.available(tx, company.context(), {
      warehouseId: company.depotId,
      productIds: [productId],
    }),
  );
  return found.get(productId);
};
const exposureOf = async (company: Company, clientId: string) =>
  ok(await company.call(api.clients.exposure, { params: { id: clientId } }));
const taxesOf = (company: Company, documentId: string) =>
  company.read((tx) =>
    tx.taxEntry.findMany({ where: { sourceId: documentId }, orderBy: { taxPointDate: 'asc' } }),
  );

describe('a draft', () => {
  it('prices the lines from the tariff and works out every total', async () => {
    const [water, client] = [await c.product(), await c.client()];
    const draft = await c.draft('FACTURE', client.id, [
      { productId: water.id, quantity: '10' },
      { productId: water.id, packagingId: water.cartonId, quantity: '2', discountRate: '10' },
    ]);
    expect(draft.number).toBeNull();
    expect(draft.draftRef).toMatch(/^BR-[0-9A-F]{6}$/);
    expect(draft.lines.map((l) => [l.unitPriceHt, l.baseQuantity, l.lineHt])).toEqual([
      ['100.0000', '10.0000', '1000.0000'],
      ['2400.0000', '48.0000', '4320.0000'],
    ]);
    expect(draft.totals).toMatchObject({ ht: '5320.0000', tva: '1010.8000', ttc: '6330.8000' });
    expect(draft.lines[1]?.warnings).toEqual(['PRICE_OVERRIDDEN']);
    expect(draft.lines[0]).toMatchObject({ unitCost: '60.0000', marginRate: '66.6667' });
    expect(draft.credit).toMatchObject({ exposureAfter: '6330.8000', isExceeded: false });
    expect(draft.blockers).toEqual([]);
  });

  it('is saved whole, refuses an old version, and disappears without a trace', async () => {
    const [water, client] = [await c.product(), await c.client()];
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '1' }]);
    const body = {
      version: draft.version,
      clientId: client.id,
      lines: [{ productId: water.id, quantity: '3' }],
    };
    const saved = ok(await c.call(api.salesDocuments.save, { params: { id: draft.id }, body }));
    expect(saved.totals.ht).toBe('300.0000');
    const late = await c.call(api.salesDocuments.save, { params: { id: draft.id }, body });
    expect(late.problem.code).toBe('resource.version_conflict');
    const discarded = await c.call(api.salesDocuments.discard, {
      params: { id: draft.id },
      body: { version: saved.version },
    });
    expect(discarded.status).toBe(204);
  });

  it('adds the bonus goods of a promotion, and only once', async () => {
    const [water, client] = [await c.product(), await c.client()];
    ok(
      await c.call(api.promotions.create, {
        body: {
          code: `P${water.id.slice(-8)}`,
          nameFr: '10 + 1',
          kind: 'FREE_UNITS',
          startsOn: '2026-01-01',
          rules: [
            { productId: water.id, buyQuantity: '10', freeQuantity: '1', isRepeatable: true },
          ],
        },
      }),
    );
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '20' }]);
    expect(draft.lines.map((l) => [l.quantity, l.isFreeGoods, l.lineHt])).toEqual([
      ['20.0000', false, '2000.0000'],
      ['2.0000', true, '0.0000'],
    ]);
    const other = await c.product();
    const two = await c.draft('FACTURE', client.id, [
      { productId: water.id, quantity: '20' },
      { productId: other.id, quantity: '1' },
    ]);
    // The free goods stand under the line that earned them.
    expect(two.lines.map((l) => l.productId)).toEqual([water.id, water.id, other.id]);
    const saved = ok(
      await c.call(api.salesDocuments.save, {
        params: { id: draft.id },
        body: {
          version: draft.version,
          clientId: client.id,
          lines: draft.lines.map(({ productId, quantity, isFreeGoods, promotionId }) => ({
            productId,
            quantity,
            isFreeGoods,
            promotionId: isFreeGoods ? promotionId : null,
          })),
        },
      }),
    );
    expect(saved.lines).toHaveLength(2);
    // 22 pieces cost 1320 and bring 2000.
    expect(saved.lines[0]?.marginRate).toBe('51.5152');
    const { document } = ok(await c.validate(saved));
    expect(await stockOf(c, water.id)).toBe('9978.0000');
    expect(document.costTotal).toBe('1320.0000');
  });
});

describe('Devis, BC, BL, Facture', () => {
  it('moves stock, debt and tax once each, at the right step', async () => {
    const own = await w.company();
    const [water, client] = [await own.product({ stock: '100' }), await own.client()];
    const quote = await own.draft('DEVIS', client.id, [{ productId: water.id, quantity: '30' }]);
    const devis = ok(await own.validate(quote)).document;
    expect(devis.number).toBe('DEV-2026-000001');

    const convert = async (id: string, body: object) =>
      ok(await own.call(api.salesDocuments.convert, { params: { id }, body }));
    const order = ok(await own.validate(await convert(devis.id, { to: 'BC' }))).document;
    expect(await stockOf(own, water.id)).toBe('70.0000');

    const line = order.lines[0];
    const part = await convert(order.id, {
      to: 'BL',
      lines: [{ lineId: line?.id, quantity: '20' }],
    });
    const delivery = ok(await own.validate(part)).document;
    expect(delivery.fulfilmentStatus).toBe('OPEN');
    // 20 have left and 10 are still set aside for the order.
    expect(await stockOf(own, water.id)).toBe('70.0000');
    expect(await exposureOf(own, client.id)).toMatchObject({
      balance: '0.0000',
      uninvoiced: '2380.0000',
      total: '2380.0000',
    });
    expect(await taxesOf(own, delivery.id)).toEqual([]);

    const reloaded = ok(await own.call(api.salesDocuments.get, { params: { id: order.id } }));
    expect(reloaded.fulfilmentStatus).toBe('PARTIAL');
    expect(reloaded.lines[0]?.remainingQuantity).toBe('10.0000');

    const invoice = ok(await own.validate(await convert(delivery.id, { to: 'FACTURE' }))).document;
    expect(invoice).toMatchObject({
      number: 'FAC-2026-000001',
      totalTtc: '2380.0000',
      settlementStatus: 'UNPAID',
      costTotal: '1200.0000',
      marginTotal: '800.0000',
    });
    expect(invoice.amountInWords?.fr).toBe('deux mille trois cent quatre-vingts dinars algériens');
    expect(invoice.chain.map((step) => step.type)).toEqual(['DEVIS', 'BC', 'BL', 'FACTURE']);
    expect(await stockOf(own, water.id)).toBe('70.0000');
    expect(await exposureOf(own, client.id)).toMatchObject({
      balance: '2380.0000',
      uninvoiced: '0.0000',
    });
    const taxes = await taxesOf(own, invoice.id);
    expect(taxes.map((e) => [e.tvaCode, e.baseHt.toFixed(2), e.taxAmount.toFixed(2)])).toEqual([
      ['TVA19', '2000.00', '380.00'],
    ]);

    const again = await own.call(api.salesDocuments.convert, {
      params: { id: delivery.id },
      body: { to: 'FACTURE' },
    });
    expect(again.problem.code).toBe('sales.document_empty');

    const closed = ok(
      await own.call(api.salesDocuments.close, {
        params: { id: order.id },
        body: { reason: 'Le client ne veut plus le reste' },
      }),
    );
    expect(closed.fulfilmentStatus).toBe('CLOSED');
    expect(await stockOf(own, water.id)).toBe('80.0000');
  });

  it('never delivers more than was ordered, even from two drafts', async () => {
    const [water, client] = [await c.product(), await c.client()];
    const order = ok(
      await c.validate(await c.draft('BC', client.id, [{ productId: water.id, quantity: '10' }])),
    ).document;
    const toDeliver = () =>
      c.call(api.salesDocuments.convert, { params: { id: order.id }, body: { to: 'BL' } });
    const [first, second] = [ok(await toDeliver()), ok(await toDeliver())];
    ok(await c.validate(first));
    const refused = await c.validate(second);
    expect(refused.problem).toMatchObject({
      code: 'sales.quantity_exceeds_source',
      params: { lineNo: 1, remaining: '0.0000' },
    });
  });

  it('accepts an order larger than the stock, and sets aside what is there', async () => {
    const [water, client] = [await c.product({ stock: '4' }), await c.client()];
    ok(await c.validate(await c.draft('BC', client.id, [{ productId: water.id, quantity: '10' }])));
    expect(await stockOf(c, water.id)).toBe('0.0000');
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '1' }]);
    expect(draft.lines[0]?.warnings).toEqual(['STOCK_SHORT']);
    expect((await c.validate(draft)).problem.code).toBe('inventory.insufficient_stock');
  });
});

describe('the proof', () => {
  it('hashes the document as it can be read again later', async () => {
    const [water, client] = [await c.product(), await c.client()];
    const { document } = ok(
      await c.validate(
        await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '7' }], {
          globalDiscountRate: '3',
          notes: 'Livraison le matin',
        }),
      ),
    );
    const entry = await c.read((tx) =>
      tx.iscaChainEntry.findFirstOrThrow({ where: { recordId: document.id } }),
    );
    const again = await c.read((tx) => salesDocumentSerializer.payloads(tx, [document.id]));
    const payload = again.get(document.id);
    if (!payload) throw new Error('The serializer must find a validated document');
    expect(sha256Hex(canonicalize(payload))).toBe(entry.payloadHash);
    expect(document.integrity).toEqual({
      sequenceNo: entry.sequenceNo.toString(),
      recordHash: entry.recordHash,
    });
  });

  it('cannot be edited, validated twice or deleted', async () => {
    const [water, client] = [await c.product(), await c.client()];
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '1' }]);
    const { document } = ok(await c.validate(draft));
    const body = { version: document.version, clientId: client.id, lines: [] };
    const saved = await c.call(api.salesDocuments.save, { params: { id: document.id }, body });
    expect(saved.problem.code).toBe('resource.invalid_state');
    expect((await c.validate(document)).problem.code).toBe('resource.invalid_state');
    await expect(
      c.read((tx) => tx.salesDocument.deleteMany({ where: { id: document.id } })),
    ).rejects.toThrow();
  });

  it('answers a repeated F9 with the first result', async () => {
    const [water, client] = [await c.product(), await c.client()];
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '1' }]);
    const key = '0195f000-0000-7000-8000-000000000001';
    const [first, second] = [await c.validate(draft, { key }), await c.validate(draft, { key })];
    expect(second.body).toEqual(first.body);
  });
});

describe('numbers', () => {
  it('leaves no gap when 50 people validate at once and some are refused', async () => {
    const own = await w.company();
    const [water, client] = [await own.product({ stock: '45' }), await own.client()];
    const drafts = [];
    for (let i = 0; i < 50; i += 1) {
      drafts.push(await own.draft('FACTURE', client.id, [{ productId: water.id, quantity: '1' }]));
    }
    const answers = await Promise.all(
      drafts.map(async (draft) => {
        const key = randomUUID();
        let answer = await own.validate(draft, { key });
        // On a busy machine the queue is longer than a request may wait. The screen asks again.
        while (answer.status === 503) answer = await own.validate(draft, { key });
        return answer;
      }),
    );
    const failures = answers.filter((answer) => answer.status >= 400);
    expect(failures.map((f) => f.problem.code)).toEqual(
      Array.from({ length: 5 }, () => 'inventory.insufficient_stock'),
    );
    const numbers = answers
      .flatMap((answer) => (answer.status < 400 ? [ok(answer).document.number] : []))
      .sort();
    expect(numbers).toEqual(
      Array.from({ length: 45 }, (_, i) => `FAC-2026-${String(i + 1).padStart(6, '0')}`),
    );
    expect(await stockOf(own, water.id)).toBe('0.0000');
    expect(await exposureOf(own, client.id)).toMatchObject({ balance: '5355.0000' });
  }, 60_000);
});
