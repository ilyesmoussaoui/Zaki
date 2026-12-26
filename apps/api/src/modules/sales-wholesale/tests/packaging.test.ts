import { api } from '@zaki/contracts';
import { salesDocumentPrint } from '@zaki/print';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { salesPrintSources, uninvoicedSalesBetween } from '../index.js';
import { createWorld, ok, type Document, type World } from '../../../testing/sales-world.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());

/** Water in cartons at 2 856 DA TTC, each in a crate at 200 DA. */
async function bottler(rights: Parameters<World['company']>[0] = {}) {
  const c = await w.company(rights);
  const [client, water] = [await c.client(), await c.product()];
  const crate = ok(
    await c.call(api.returnables.create, {
      body: { code: 'CASIER', nameFr: 'Casier 24', nameAr: 'صندوق', depositAmount: '200' },
    }),
  );
  ok(
    await c.call(api.returnables.setOfProduct, {
      params: { id: water.id },
      body: { items: [{ packagingId: water.cartonId, returnableId: crate.id, quantity: '1' }] },
    }),
  );
  await c.setPrice(water.id, water.cartonId, '2400.0000');
  const cartons = (quantity: string) => [
    { productId: water.id, packagingId: water.cartonId, quantity },
  ];
  const crates = (quantity: string) => [{ returnableId: crate.id, quantity }];
  const sell = async (type: 'BL' | 'FACTURE', quantity: string, header: object = {}) =>
    ok(await c.validate(await c.draft(type, client.id, cartons(quantity), { ...header }))).document;
  const invoice = async (source: Document, body: object = {}) =>
    ok(
      await c.call(api.salesDocuments.convert, {
        params: { id: source.id },
        body: { to: 'FACTURE', ...body },
      }),
    );
  const credit = (source: Document, body: object) =>
    c.call(api.salesDocuments.creditNote, { params: { id: source.id }, body });
  const bringBack = async (quantity: string) =>
    ok(
      await c.call(api.packagingDeposits.record, {
        body: { partnerId: client.id, kind: 'CLIENT_RETURN', lines: crates(quantity) },
      }),
    );
  /** Crates at the client's, what the client owes, and what is delivered but not invoiced. */
  const account = async () => {
    const params = { id: client.id };
    const { items } = ok(await c.call(api.packagingDeposits.ofPartner, { params }));
    const { balance, uninvoiced } = ok(await c.call(api.clients.exposure, { params }));
    return [items[0]?.quantity ?? '0', balance, uninvoiced].map(Number);
  };
  const read = async (id: string) => ok(await c.call(api.salesDocuments.get, { params: { id } }));
  return { c, client, water, cartons, crates, sell, invoice, credit, bringBack, account, read };
}

describe('returnable packaging on a sale', () => {
  it('is owed with the goods, counted once, and stays out of the HT and the TVA', async () => {
    const s = await bottler();
    const bl = await s.sell('BL', '10');
    expect(bl).toMatchObject({
      packagingDeposits: [{ code: 'CASIER', quantity: '10.0000', amount: '2000.0000' }],
      packagingDepositTotal: '2000.0000',
      owedAmount: '30560.0000',
      totals: { ht: '24000.0000', tva: '4560.0000', ttc: '28560.0000', netPayable: '30560.0000' },
    });
    expect(await s.account()).toEqual([10, 0, 30560]);
    const invoice = ok(await s.c.validate(await s.invoice(bl))).document;
    expect(invoice).toMatchObject({ packagingDepositTotal: '2000.0000', owedAmount: '30560.0000' });
    expect(await s.account()).toEqual([10, 30560, 0]);

    const taxes = await s.c.read((tx) => tx.taxEntry.findMany({ where: { sourceId: invoice.id } }));
    expect(taxes.map((e) => e.baseHt.toFixed(2))).toEqual(['24000.00']);
    const paper = await s.c.read((tx) =>
      salesPrintSources(w.deps).salesDocument(tx, s.c.context(), invoice.id),
    );
    expect(salesDocumentPrint.parse({ ...paper, customFields: [] })).toMatchObject({
      deposits: [
        { label: 'Casier 24', labelAr: 'صندوق', quantity: '10.0000', unitDeposit: '200.0000' },
      ],
      netPayable: '30560.0000',
    });
  });

  it('keeps the crates counted at the delivery, even when the invoice is saved again', async () => {
    const s = await bottler();
    const bl = await s.sell('BL', '10', { packagingDeposits: s.crates('8') });
    const draft = await s.invoice(bl);
    const saved = ok(
      await s.c.call(api.salesDocuments.save, {
        params: { id: draft.id },
        body: {
          version: draft.version,
          clientId: s.client.id,
          notes: 'Merci',
          lines: draft.lines.map(({ productId, packagingId, quantity, sourceLineId }) => ({
            productId,
            packagingId,
            quantity,
            sourceLineId,
          })),
        },
      }),
    );
    expect([draft, saved].map((d) => d.packagingDepositTotal)).toEqual(['1600.0000', '1600.0000']);
    expect([bl, draft].map((d) => d.packagingDepositsTyped)).toEqual([true, false]);
    ok(await s.c.validate(saved));
    expect(await s.account()).toEqual([8, 30160, 0]);
  });

  it('leaves nothing uninvoiced after a BL was invoiced in two parts', async () => {
    const s = await bottler();
    const bl = await s.sell('BL', '10');
    const lines = [{ lineId: bl.lines[0]?.id, quantity: '4' }];
    ok(await s.c.validate(await s.invoice(bl, { lines })));
    expect(await s.account()).toEqual([10, 12224, 18336]);
    ok(await s.c.validate(await s.invoice(bl)));
    expect(await s.account()).toEqual([10, 30560, 0]);
  });

  it('gives accounting what is left to invoice at the end of a day, without the crates', async () => {
    const s = await bottler();
    const at = (to: string) =>
      s.c.read((tx) => uninvoicedSalesBetween(tx, s.c.context(), { from: '2026-01-01', to }));
    const june = w.clock.now;
    try {
      const bl = await s.sell('BL', '10');
      expect(await at('2026-05-31')).toEqual([]);
      const whole = [{ number: bl.number, goodsHt: '24000.0000', tva: '4560.0000' }];
      expect(await at('2026-06-30')).toMatchObject(whole);
      w.clock.now = new Date('2026-07-03T09:00:00.000Z');
      const lines = [{ lineId: bl.lines[0]?.id, quantity: '4' }];
      ok(await s.c.validate(await s.invoice(bl, { lines })));
      expect(await at('2026-07-31')).toMatchObject([{ goodsHt: '14400.0000', tva: '2736.0000' }]);
      ok(await s.c.validate(await s.invoice(bl)));
      expect(await at('2026-07-31')).toEqual([]);
      // Invoiced since, but not at the end of June.
      expect(await at('2026-06-30')).toMatchObject(whole);
    } finally {
      w.clock.now = june;
    }
  });

  it('bills the crates of every BL of the month, at the price each was delivered', async () => {
    const s = await bottler();
    const { c } = s;
    await w.t.sql(
      `UPDATE dossiers SET bl_authorization_no = '12/2026', bl_authorization_date = '2026-01-02'
        WHERE tenant_id = $1`,
      [c.tenantId],
    );
    await w.t.sql('UPDATE customer_accounts SET is_regular = true WHERE tenant_id = $1', [
      c.tenantId,
    ]);
    await s.sell('BL', '1');
    const [crate] = ok(await c.call(api.returnables.list)).items;
    if (!crate) throw new Error('The crate is missing');
    ok(
      await c.call(api.returnables.update, {
        params: { id: crate.id },
        body: { depositAmount: '250', version: crate.version },
      }),
    );
    await s.sell('BL', '2');
    const june = w.clock.now;
    w.clock.now = new Date('2026-07-03T09:00:00.000Z');
    try {
      const body = { clientId: s.client.id, month: '2026-06' };
      const draft = ok(await c.call(api.salesDocuments.recap, { body }));
      expect(draft).toMatchObject({
        packagingDeposits: [{ quantity: '3.0000', amount: '700.0000' }],
      });
      const { document } = ok(await c.validate(draft));
      expect(document.owedAmount).toBe('9268.0000');
      expect(await s.account()).toEqual([3, 9268, 0]);
    } finally {
      w.clock.now = june;
    }
  });

  it('is paid with the goods, and counts against the credit limit', async () => {
    const s = await bottler({ flags: { hard_block_credit_limit: true } });
    const cashbox = ok(
      await s.c.call(api.treasuryAccounts.create, {
        body: { code: 'CAISSE', name: 'Caisse', kind: 'CASHBOX' },
      }),
    );
    const pay = async (amount: string) => {
      const draft = await s.c.draft('FACTURE', s.client.id, s.cartons('1'));
      const payment = { parts: [{ mode: 'CASH', accountId: cashbox.id, amount }] };
      return s.c.validate(draft, { body: { payment } });
    };
    expect(ok(await pay('2856.0000')).document.settlementStatus).toBe('PARTIAL');
    const { document, receipts } = ok(await pay('3056.0000'));
    expect(document).toMatchObject({ settlementStatus: 'PAID', settledAmount: '3056.0000' });
    expect(receipts).toMatchObject([{ amount: '3056.0000' }]);
    expect(await s.account()).toEqual([2, 200, 0]);
    expect((await pay('3057.0000')).problem.fields?.[0]?.code).toBe('exceeds_total');

    // The goods alone would fit.
    const small = await s.c.client({ creditLimit: '2900' });
    const clerk = await s.c.person(['sales.document.read', 'sales.document.validate']);
    const refused = await s.c.validate(await s.c.draft('BL', small.id, s.cartons('1')), {}, clerk);
    expect(refused.problem).toMatchObject({
      code: 'sales.credit_limit_exceeded',
      params: { exposureAfter: '3056.0000' },
    });
  });

  it('costs nothing and shows nothing while the option is off', async () => {
    const c = await w.company({ modules: { packaging_deposits: false } });
    const [client, water] = [await c.client(), await c.product()];
    const lines = [{ productId: water.id, quantity: '10' }];
    const { document } = ok(await c.validate(await c.draft('FACTURE', client.id, lines)));
    expect(document).toMatchObject({
      owedAmount: '1190.0000',
      totals: { netPayable: '1190.0000' },
    });
    expect(document).not.toHaveProperty('packagingDeposits');
  });
});

describe('returnable packaging on an avoir', () => {
  it('comes back with the goods, and only then', async () => {
    const s = await bottler();
    const invoice = await s.sell('FACTURE', '10');
    const lines = [{ lineId: invoice.lines[0]?.id, quantity: '4' }];
    const kept = ok(await s.credit(invoice, { reason: 'OTHER', returnsGoods: false, lines }));
    expect(kept.packagingDepositTotal).toBe('0.0000');
    const back = ok(await s.credit(invoice, { reason: 'RETURN', returnsGoods: true, lines }));
    expect(ok(await s.c.validate(back)).document).toMatchObject({
      packagingDeposits: [{ quantity: '4.0000' }],
      owedAmount: '12224.0000',
      settlementStatus: 'PAID',
    });
    expect(await s.account()).toEqual([6, 18336, 0]);
    expect(await s.read(invoice.id)).toMatchObject({
      creditedAmount: '12224.0000',
      settledAmount: '12224.0000',
      cancellationStatus: 'PARTIALLY_CREDITED',
    });
    const typed = { reason: 'RETURN', returnsGoods: true, packagingDeposits: s.crates('7') };
    expect((await s.credit(invoice, typed)).problem.fields?.[0]).toMatchObject({
      path: 'packagingDeposits.0.quantity',
      code: 'exceeds_invoice',
    });
  });

  it('never credits crates twice, and still cancels the invoice', async () => {
    const s = await bottler();
    const invoice = await s.sell('FACTURE', '10');
    const early = ok(await s.credit(invoice, { reason: 'RETURN', returnsGoods: true }));
    expect(early.packagingDepositTotal).toBe('2000.0000');
    await s.bringBack('3');
    expect(await s.account()).toEqual([7, 29960, 0]);
    // It was drafted for ten crates. Three of them have been credited since.
    expect((await s.c.validate(early)).problem.code).toBe('inventory.deposit_exceeds_balance');
    const draft = ok(await s.credit(invoice, { reason: 'RETURN', returnsGoods: true }));
    expect(draft.packagingDepositTotal).toBe('1400.0000');
    ok(await s.c.validate(draft));
    expect(await s.account()).toEqual([0, 0, 0]);
    expect((await s.read(invoice.id)).cancellationStatus).toBe('CANCELLED');
  });

  it('gives the money back and leaves the crates out when the BL will be invoiced again', async () => {
    const s = await bottler();
    const bl = await s.sell('BL', '10');
    const invoice = ok(await s.c.validate(await s.invoice(bl))).document;
    await s.bringBack('4');
    const avoir = ok(await s.credit(invoice, { reason: 'CANCELLATION', returnsGoods: false }));
    expect(avoir.owedAmount).toBe('30560.0000');
    ok(await s.c.validate(avoir));
    expect(await s.account()).toEqual([6, -800, 30560]);
    ok(await s.c.validate(await s.invoice(bl)));
    expect(await s.account()).toEqual([6, 29760, 0]);
  });

  it('credits no more crates than the invoice billed', async () => {
    const s = await bottler();
    await s.sell('BL', '10');
    const invoice = await s.sell('FACTURE', '5', { packagingDeposits: s.crates('2') });
    const all = ok(await s.credit(invoice, { reason: 'RETURN', returnsGoods: true }));
    expect(all.packagingDeposits).toMatchObject([{ quantity: '2.0000' }]);
    const lines = [{ lineId: invoice.lines[0]?.id, quantity: '2' }];
    const part = ok(await s.credit(invoice, { reason: 'RETURN', returnsGoods: true, lines }));
    ok(await s.c.validate(part));
    const rest = ok(await s.credit(invoice, { reason: 'RETURN', returnsGoods: true }));
    expect(rest.packagingDeposits).toEqual([]);
  });
});
