import { api } from '@zaki/contracts';
import { customerStatementPrint, salesDocumentPrint } from '@zaki/print';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientDirectory, salesPrintSources, uninvoicedDeliveries } from '../index.js';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());

const paper = async (c: Company, id: string) => {
  const found = await c.read((tx) => salesPrintSources(w.deps).salesDocument(tx, c.context(), id));
  return found && salesDocumentPrint.parse({ ...found, customFields: [] });
};

describe('the paper of a sale', () => {
  it('shows a draft without a number, and the invoice with its BL, its payment and its proof', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '10' }]);
    expect(await paper(c, draft.id)).toMatchObject({
      number: null,
      proof: null,
      buyer: { legalName: client.legalName, nif: client.nif },
      lines: [
        {
          description: 'Eau minérale 1,5 L',
          quantity: '10.0000',
          packagingLabel: 'Bouteille',
          packagingLabelAr: 'قارورة',
        },
      ],
      netPayable: '1190.0000',
    });
    const delivery = ok(await c.validate(draft)).document;
    const invoice = ok(
      await c.call(api.salesDocuments.convert, {
        params: { id: delivery.id },
        body: { to: 'FACTURE' },
      }),
    );
    const cashbox = ok(
      await c.call(api.treasuryAccounts.create, {
        body: { code: 'CAISSE', name: 'Caisse', kind: 'CASHBOX' },
      }),
    );
    const payment = { parts: [{ mode: 'CASH', accountId: cashbox.id, amount: '1190.0000' }] };
    const paid = ok(await c.validate(invoice, { body: { payment } })).document;
    expect(await paper(c, paid.id)).toMatchObject({
      number: 'FAC-2026-000001',
      totalTtc: '1190.0000',
      stampDuty: paid.totals.stampDuty,
      netPayable: paid.totals.netPayable,
      payment: { mode: 'CASH', isCollected: true, date: paid.issueDate },
      sources: [{ number: 'BL-2026-000001', documentType: 'BL' }],
      cancelledBy: null,
      proof: paid.integrity,
    });
  });

  it('marks a cancelled invoice, and names it on the avoir once', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '1' }]);
    const invoice = ok(await c.validate(draft)).document;
    expect(await paper(c, invoice.id)).toMatchObject({ payment: { isCollected: false } });
    const avoir = ok(
      await c.call(api.salesDocuments.creditNote, {
        params: { id: invoice.id },
        body: { reason: 'CANCELLATION', returnsGoods: true },
      }),
    );
    ok(await c.validate(avoir));
    expect((await paper(c, invoice.id))?.cancelledBy).toEqual({
      number: 'AV-2026-000001',
      issueDate: avoir.issueDate,
    });
    expect(await paper(c, avoir.id)).toMatchObject({
      corrects: { number: invoice.number },
      sources: [],
      avoirReason: 'CANCELLATION',
    });
  });

  it('is nothing for the document of another company', async () => {
    const [a, b] = [await w.company(), await w.company()];
    const [client, water] = [await a.client(), await a.product()];
    const draft = await a.draft('DEVIS', client.id, [{ productId: water.id, quantity: '1' }]);
    expect(await paper(b, draft.id)).toBeNull();
  });
});

describe('the statement of a client', () => {
  it('ages the debt as it was on its last day', async () => {
    const c = await w.company();
    const [client, water] = [await c.client({ paymentTermDays: 0 }), await c.product()];
    const today = w.clock.now;
    const invoice = async (day: string, quantity: string) => {
      w.clock.now = new Date(`${day}T09:00:00.000Z`);
      const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity }]);
      return ok(await c.validate(draft)).document;
    };
    const first = await invoice('2026-06-16', '10');
    await invoice('2026-08-01', '1');
    const avoir = ok(
      await c.call(api.salesDocuments.creditNote, {
        params: { id: first.id },
        body: { reason: 'CANCELLATION', returnsGoods: true },
      }),
    );
    ok(await c.validate(avoir));
    ok(await c.validate(await c.draft('BL', client.id, [{ productId: water.id, quantity: '2' }])));
    const statement = async (from: string, to: string) =>
      c.read(async (tx) => {
        const found = await salesPrintSources(w.deps).clientStatement(tx, c.context(), {
          clientId: client.id,
          from,
          to,
        });
        const company = { legalName: 'SARL Zaki', address: 'Oran' };
        return customerStatementPrint.parse({ ...found, company });
      });

    expect(await statement('2026-07-01', '2026-07-31')).toMatchObject({
      openingBalance: '1190.0000',
      entries: [],
      closingBalance: '1190.0000',
      uninvoicedDeliveries: '0.0000',
      aging: { days31To60: '1190.0000', days0To30: '0.0000' },
      pendingInstruments: null,
    });
    expect(await statement('2026-07-01', '2026-08-01')).toMatchObject({
      closingBalance: '119.0000',
      uninvoicedDeliveries: '238.0000',
      aging: { notDue: '119.0000', days31To60: '0.0000' },
      pendingInstruments: '0.0000',
    });
    w.clock.now = today;
  });
});

describe('what tax returns ask sales', () => {
  it('counts deliveries of the period that no invoice covers', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '1' }]);
    ok(await c.validate(draft));
    const ask = (from: string, to: string) =>
      c.read((tx) => uninvoicedDeliveries(tx, { ...c.context(), from, to }));
    expect(await ask('2026-06-01', '2026-06-30')).toMatchObject([
      { code: 'UNINVOICED_DELIVERIES', count: 1 },
    ]);
    expect(await ask('2026-05-01', '2026-05-31')).toEqual([]);
  });

  it('gives the identity of clients and the state of their numbers', async () => {
    const c = await w.company();
    const client = await c.client();
    const found = await c.read((tx) => clientDirectory(tx, [client.id], w.clock.now));
    expect(found.get(client.id)).toMatchObject({
      name: client.legalName,
      nif: client.nif,
      nifState: 'UNVERIFIED',
    });
  });
});
