import { api } from '@zaki/contracts';
import { renderDocument, salesDocumentPrint } from '@zaki/print';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createWorld,
  ok,
  type Company,
  type Document,
  type World,
} from '../../../testing/sales-world.js';

import { salesPrintSources } from '../index.js';

let w: World;
let c: Company;
beforeAll(async () => {
  w = await createWorld();
  c = await w.company();
});
afterAll(() => w.close());

const stockOf = async (productId: string) =>
  (
    await c.read((tx) =>
      w.inventory.available(tx, c.context(), { warehouseId: c.depotId, productIds: [productId] }),
    )
  ).get(productId);
const exposureOf = async (id: string) => ok(await c.call(api.clients.exposure, { params: { id } }));
const read = async (id: string) => ok(await c.call(api.salesDocuments.get, { params: { id } }));
const taxesOf = async (documentId: string) =>
  (
    await c.read((tx) =>
      tx.taxEntry.findMany({ where: { sourceId: documentId }, orderBy: { createdAt: 'asc' } }),
    )
  ).map((e) => [e.tvaCode, e.baseHt.toFixed(2), e.taxAmount.toFixed(2)]);
const credit = (invoice: Document, body: object) =>
  c.call(api.salesDocuments.creditNote, { params: { id: invoice.id }, body });

async function invoiced(
  quantity = '10',
  more: { via?: 'BL'; header?: Record<string, unknown> } = {},
) {
  const [client, water] = [await c.client(), await c.product()];
  const lines = [{ productId: water.id, quantity }];
  if (more.via) {
    const bl = ok(await c.validate(await c.draft('BL', client.id, lines, more.header))).document;
    const draft = ok(
      await c.call(api.salesDocuments.convert, { params: { id: bl.id }, body: { to: 'FACTURE' } }),
    );
    return { client, water, bl, invoice: ok(await c.validate(draft)).document };
  }
  const draft = await c.draft('FACTURE', client.id, lines, more.header);
  return { client, water, bl: null, invoice: ok(await c.validate(draft)).document };
}

describe('goods that come back', () => {
  it('return to stock at their cost, lower the debt, and give the TVA back', async () => {
    const { client, water, invoice } = await invoiced();
    const draft = ok(
      await credit(invoice, {
        reason: 'RETURN',
        returnsGoods: true,
        lines: [{ lineId: invoice.lines[0]?.id, quantity: '4' }],
      }),
    );
    expect(draft).toMatchObject({ avoirKind: 'PARTIAL', totalTtc: '476.0000', credit: null });
    const { document: avoir } = ok(await c.validate(draft));
    expect(avoir).toMatchObject({
      number: 'AV-2026-000001',
      settlementStatus: 'PAID',
      costTotal: '240.0000',
    });
    expect(await stockOf(water.id)).toBe('9994.0000');
    expect(await exposureOf(client.id)).toMatchObject({ balance: '714.0000' });
    expect(await taxesOf(avoir.id)).toEqual([['TVA19', '-400.00', '-76.00']]);
    expect(await read(invoice.id)).toMatchObject({
      creditedAmount: '476.0000',
      settledAmount: '476.0000',
      settlementStatus: 'PARTIAL',
      cancellationStatus: 'PARTIALLY_CREDITED',
      lines: [{ remainingQuantity: '6.0000' }],
    });

    const tooMuch = await credit(invoice, {
      reason: 'RETURN',
      returnsGoods: true,
      lines: [{ lineId: invoice.lines[0]?.id, quantity: '7' }],
    });
    expect(tooMuch.problem).toMatchObject({
      code: 'sales.quantity_exceeds_source',
      params: { lineNo: 1, remaining: '6.0000' },
    });
  });

  it('come back from an invoice made from a BL as well', async () => {
    const { water, invoice } = await invoiced('10', { via: 'BL' });
    const draft = ok(await credit(invoice, { reason: 'RETURN', returnsGoods: true }));
    ok(await c.validate(draft));
    expect(await stockOf(water.id)).toBe('10000.0000');
    expect(await read(invoice.id)).toMatchObject({
      cancellationStatus: 'CANCELLED',
      settlementStatus: 'PAID',
    });
  });
});

describe('the discounts of an invoice', () => {
  it('are said on its avoir, the one of the line apart from the one of the whole', async () => {
    const [client, water] = [await c.client(), await c.product()];
    const lines = [{ productId: water.id, quantity: '10', discountRate: '10' }];
    const header = { globalDiscountRate: '2.5' };
    const sale = await c.draft('FACTURE', client.id, lines, header);
    const invoice = ok(await c.validate(sale)).document;
    // 10 x 100, less 10 %, less 2,5 %.
    expect(invoice.totals.ht).toBe('877.5000');
    const lineId = invoice.lines[0]?.id;
    const draft = ok(
      await credit(invoice, {
        reason: 'RETURN',
        returnsGoods: true,
        lines: [{ lineId, quantity: '4' }],
      }),
    );
    expect(draft).toMatchObject({
      lines: [{ discountAmount: '40.0000', globalDiscountShare: '9.0000', lineHt: '351.0000' }],
      totals: { grossHt: '400.0000', lineDiscount: '40.0000', globalDiscount: '9.0000' },
    });
    const { document } = ok(await c.validate(draft));
    const paper = await c.read((tx) =>
      salesPrintSources(w.deps).salesDocument(tx, c.context(), document.id),
    );
    const { html } = renderDocument(salesDocumentPrint.parse({ ...paper, customFields: [] }), {
      locale: 'fr',
      fontCss: '',
    });
    const words = html.replaceAll(/<[^>]+>/g, '|').replaceAll(/\|+/g, '|');
    expect(words).toMatch(/\|360,00\|/);
    expect(words).toContain('Remise|-9,00|');
  });
});

describe('an amount taken off', () => {
  it('moves no stock and leaves the goods to be returned later', async () => {
    const { water, invoice } = await invoiced();
    const lineId = invoice.lines[0]?.id;
    const body = { reason: 'PRICE_CORRECTION', returnsGoods: false };
    const draft = ok(await credit(invoice, { ...body, lines: [{ lineId, amountHt: '50' }] }));
    expect(draft.totals).toMatchObject({ ht: '50.0000', tva: '9.5000', ttc: '59.5000' });
    ok(await c.validate(draft));
    expect(await stockOf(water.id)).toBe('9990.0000');
    expect((await read(invoice.id)).lines[0]?.remainingQuantity).toBe('10.0000');

    const rest = ok(await credit(invoice, { reason: 'RETURN', returnsGoods: true }));
    // What was already given back is not given twice.
    expect(rest.totals.ttc).toBe('1130.5000');
    ok(await c.validate(rest));
    expect((await read(invoice.id)).cancellationStatus).toBe('CANCELLED');
  });

  it('refuses a quantity, and refuses to move goods', async () => {
    const { invoice } = await invoiced();
    const lineId = invoice.lines[0]?.id;
    const answers = [
      await credit(invoice, {
        reason: 'DISCOUNT',
        returnsGoods: false,
        lines: [{ lineId, quantity: '1' }],
      }),
      await credit(invoice, {
        reason: 'DISCOUNT',
        returnsGoods: true,
        lines: [{ lineId, amountHt: '1' }],
      }),
    ];
    expect(answers.map((a) => a.problem.fields?.[0]?.code)).toEqual([
      'amount_expected',
      'price_only',
    ]);
  });
});

describe('a cancelled invoice', () => {
  it('leaves its BL to be invoiced again when the goods stayed with the client', async () => {
    const { client, water, bl, invoice } = await invoiced('10', { via: 'BL' });
    const draft = ok(await credit(invoice, { reason: 'CANCELLATION', returnsGoods: false }));
    expect(draft.avoirKind).toBe('FULL');
    ok(await c.validate(draft));
    expect(await stockOf(water.id)).toBe('9990.0000');
    expect(await exposureOf(client.id)).toMatchObject({
      balance: '0.0000',
      uninvoiced: '1190.0000',
    });
    expect((await read(bl?.id ?? '')).fulfilmentStatus).toBe('OPEN');

    const again = ok(
      await c.call(api.salesDocuments.convert, {
        params: { id: bl?.id ?? '' },
        body: { to: 'FACTURE' },
      }),
    );
    ok(await c.validate(again));
    expect(await exposureOf(client.id)).toMatchObject({
      balance: '1190.0000',
      uninvoiced: '0.0000',
    });
  });

  it('is never credited twice, even by two people at once', async () => {
    const { invoice } = await invoiced();
    const body = { reason: 'CANCELLATION', returnsGoods: true };
    const [a, b] = [ok(await credit(invoice, body)), ok(await credit(invoice, body))];
    const answers = await Promise.all([c.validate(a), c.validate(b)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    const full = await credit(invoice, body);
    expect(full.problem.code).toBe('sales.document_empty');
  });

  it('adds up to the invoice to the centime, whatever the discounts', async () => {
    const { client, invoice } = await invoiced('7', { header: { globalDiscountAmount: '33.33' } });
    for (const quantity of ['1', '2', '4']) {
      const lines = [{ lineId: invoice.lines[0]?.id, quantity }];
      ok(
        await c.validate(
          ok(await credit(invoice, { reason: 'RETURN', returnsGoods: true, lines })),
        ),
      );
    }
    expect(await read(invoice.id)).toMatchObject({
      creditedAmount: invoice.totalTtc,
      cancellationStatus: 'CANCELLED',
    });
    expect(await exposureOf(client.id)).toMatchObject({ balance: '0.0000' });
  });

  it('needs its own permission', async () => {
    const { invoice } = await invoiced();
    const draft = ok(await credit(invoice, { reason: 'CANCELLATION', returnsGoods: true }));
    const seller = await c.person(['sales.document.read', 'sales.document.validate']);
    expect((await c.validate(draft, {}, seller)).status).toBe(403);
  });
});

describe('the TVA of services', () => {
  it('falls due as the client pays, and an unpaid cancellation leaves nothing due', async () => {
    const client = await c.client();
    const [water, transport] = [
      await c.product(),
      await c.product({ kind: 'SERVICE', nameFr: 'Transport', price: '500' }),
    ];
    const draft = await c.draft('FACTURE', client.id, [
      { productId: water.id, quantity: '10' },
      { productId: transport.id, quantity: '1' },
    ]);
    const { document: invoice } = ok(await c.validate(draft));
    expect(invoice.totals.ttc).toBe('1785.0000');
    expect(await taxesOf(invoice.id)).toEqual([['TVA19', '1000.00', '190.00']]);

    // Half is paid, then the invoice is cancelled.
    await c.validating(async (tx, v) => {
      const [debt] = await w.partners.ledger.openItems(tx, v, {
        partnerId: client.id,
        side: 'CUSTOMER',
      });
      const { entryId } = await w.partners.ledger.post(tx, v, {
        partnerId: client.id,
        side: 'CUSTOMER',
        kind: 'ADJUSTMENT',
        amount: '-892.5000',
        date: v.fiscalDate,
        dueDate: null,
        reference: null,
        label: 'Paiement',
      });
      await w.partners.ledger.allocate(tx, v, {
        creditEntryId: entryId,
        date: v.fiscalDate,
        to: [{ debitEntryId: debt?.entryId ?? '', amount: '892.5000' }],
      });
    });
    expect(await taxesOf(invoice.id)).toEqual([
      ['TVA19', '1000.00', '190.00'],
      ['TVA19', '250.00', '47.50'],
    ]);
    const avoir = ok(
      await c.validate(ok(await credit(invoice, { reason: 'CANCELLATION', returnsGoods: true }))),
    ).document;
    const all = [...(await taxesOf(invoice.id)), ...(await taxesOf(avoir.id))];
    const total = all.reduce((sum, [, , tva]) => sum + Number(tva), 0);
    // The other half is still the client's credit: its TVA goes back when the money does.
    expect(total).toBeCloseTo(47.5, 4);
  });
});
