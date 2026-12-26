import { api } from '@zaki/contracts';
import { salesDocumentPrint } from '@zaki/print';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { salesPrintSources } from '../index.js';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());

/** A company with a cashbox, one regular client and water at 119,00 TTC a bottle. */
async function shop() {
  const c = await w.company({ flags: { enable_check_portfolio: true } });
  await w.t.sql(
    `UPDATE dossiers SET bl_authorization_no = 'DCW-16/118', bl_authorization_date = '2026-01-15'
      WHERE id = $1`,
    [c.dossierId],
  );
  const [client, water] = [await c.client({ isRegular: true }), await c.product()];
  const cashbox = ok(
    await c.call(api.treasuryAccounts.create, {
      body: { code: 'CAISSE', name: 'Caisse', kind: 'CASHBOX' },
    }),
  );
  const cash = (amount: string) => ({ mode: 'CASH', accountId: cashbox.id, amount });
  const deliver = async (quantity: string, ...parts: object[]) =>
    ok(
      await c.validate(await c.draft('BL', client.id, [{ productId: water.id, quantity }]), {
        body: parts.length > 0 ? { payment: { parts } } : {},
      }),
    );
  const invoice = async (id: string, lines?: { lineId: string; quantity: string }[]) =>
    ok(
      await c.call(api.salesDocuments.convert, {
        params: { id },
        body: { to: 'FACTURE', ...(lines && { lines }) },
      }),
    );
  const account = async () => ok(await c.call(api.clients.exposure, { params: { id: client.id } }));
  const receipts = () =>
    c.read((tx) => tx.payment.findMany({ where: { dossierId: c.dossierId, direction: 'IN' } }));
  return { c, client, cash, deliver, invoice, account, receipts };
}

const paper = async (c: Company, id: string) => {
  const found = await c.read((tx) => salesPrintSources(w.deps).salesDocument(tx, c.context(), id));
  return salesDocumentPrint.parse({ ...found, customFields: [] });
};

describe('the invoice of a BL that was already paid', () => {
  it('is paid by the money of its BL, with one receipt and one stamp duty', async () => {
    const { c, cash, deliver, invoice, account, receipts } = await shop();
    const { document: bl, receipts: taken } = await deliver('10', cash('1190'));
    const draft = await invoice(bl.id);
    const prepayments = [
      {
        number: taken[0]?.number,
        date: bl.issueDate,
        amount: '1190.0000',
        stampDuty: '12.0000',
      },
    ];
    expect(draft).toMatchObject({ prepayments });

    const { document, receipts: again } = ok(await c.validate(draft));
    expect(again).toEqual([]);
    expect(document).toMatchObject({
      prepayments,
      paymentTerms: 'CASH',
      settlementStatus: 'PAID',
      settledAmount: '1190.0000',
      totals: { stampDuty: '0.0000', netPayable: '1190.0000' },
    });
    expect(await receipts()).toHaveLength(1);
    expect(await account()).toMatchObject({ balance: '0.0000', total: '0.0000' });
    expect(await paper(c, document.id)).toMatchObject({
      netPayable: '1190.0000',
      payment: { mode: 'CASH', date: bl.issueDate, isCollected: true },
      prepayments: [{ number: taken[0]?.number, amount: '1190.0000', stampDuty: '12.0000' }],
    });
  });

  it('refuses the cash that an old screen still asks for', async () => {
    const { c, cash, deliver, invoice, receipts } = await shop();
    const paid = await invoice((await deliver('10', cash('1190'))).document.id);
    const pay = (draft: typeof paid, part: object) =>
      c.validate(draft, { body: { payment: { parts: [part] } } });
    const { amount: _, ...tendered } = { ...cash('0'), tendered: '1500' };
    for (const part of [cash('1190'), cash('1'), tendered]) {
      expect((await pay(paid, part)).problem.code).toBe('sales.already_paid');
    }
    const half = await invoice((await deliver('10', cash('500'))).document.id);
    expect((await pay(half, cash('1190'))).problem.code).toBe('sales.already_paid');
    expect(await receipts()).toHaveLength(2);
  });

  it('collects only the rest of a BL paid in part', async () => {
    const { c, cash, deliver, invoice, account } = await shop();
    const draft = await invoice((await deliver('10', cash('500'))).document.id);
    const { document, receipts } = ok(
      await c.validate(draft, { body: { payment: { parts: [cash('690')] } } }),
    );
    expect(receipts).toMatchObject([{ amount: '690.0000', stampDuty: '7.0000' }]);
    expect(document).toMatchObject({
      settlementStatus: 'PAID',
      prepayments: [{ amount: '500.0000' }],
      totals: { stampDuty: '7.0000', netPayable: '1197.0000' },
    });
    expect(await account()).toMatchObject({ balance: '0.0000', total: '0.0000' });
  });

  it('leaves the rest of a BL paid in part on the account', async () => {
    const { c, cash, deliver, invoice, account } = await shop();
    const draft = await invoice((await deliver('10', cash('500'))).document.id);
    const { document } = ok(await c.validate(draft));
    expect(document).toMatchObject({ settlementStatus: 'PARTIAL', settledAmount: '500.0000' });
    expect(await account()).toMatchObject({ balance: '690.0000', total: '690.0000' });
  });

  it('spreads the money of one BL over the invoices made from it', async () => {
    const { c, cash, deliver, invoice, account } = await shop();
    const { document: bl } = await deliver('10', cash('1190'));
    const lineId = bl.lines[0]?.id ?? '';
    const first = ok(await c.validate(await invoice(bl.id, [{ lineId, quantity: '4' }])));
    expect(first.document).toMatchObject({
      settlementStatus: 'PAID',
      prepayments: [{ amount: '476.0000' }],
    });
    const second = ok(await c.validate(await invoice(bl.id)));
    expect(second.document).toMatchObject({
      settlementStatus: 'PAID',
      prepayments: [{ amount: '714.0000' }],
    });
    expect(await account()).toMatchObject({ balance: '0.0000', total: '0.0000' });
  });

  it('uses the money of every paid BL of a monthly invoice', async () => {
    const { c, client, cash, deliver, account, receipts } = await shop();
    w.clock.now = new Date('2026-06-20T09:00:00.000Z');
    await deliver('10', cash('1190'));
    await deliver('5', cash('595'));
    await deliver('2');
    w.clock.now = new Date('2026-07-02T09:00:00.000Z');
    const draft = ok(
      await c.call(api.salesDocuments.recap, { body: { clientId: client.id, month: '2026-06' } }),
    );
    expect(draft.prepayments.map((item) => item.amount)).toEqual(['1190.0000', '595.0000']);
    const { document } = ok(await c.validate(draft));
    expect(document).toMatchObject({
      settlementStatus: 'PARTIAL',
      settledAmount: '1785.0000',
      paymentTerms: 'ON_CREDIT',
      totals: { stampDuty: '0.0000' },
    });
    expect(await receipts()).toHaveLength(2);
    expect(await account()).toMatchObject({ balance: '238.0000', total: '238.0000' });
    expect((await paper(c, document.id)).payment).toMatchObject({ isCollected: false });
  });

  it('does not use the money of another BL', async () => {
    const { c, cash, deliver, invoice, account } = await shop();
    await deliver('10', cash('1190'));
    const draft = await invoice((await deliver('10')).document.id);
    expect(draft.prepayments).toEqual([]);
    expect(ok(await c.validate(draft)).document.settlementStatus).toBe('UNPAID');
    expect(await account()).toMatchObject({ balance: '0.0000', uninvoiced: '1190.0000' });
  });

  it('uses it again when the invoice is cancelled and made again', async () => {
    const { c, cash, deliver, invoice, account, receipts } = await shop();
    const { document: bl } = await deliver('10', cash('1190'));
    const wrong = ok(await c.validate(await invoice(bl.id))).document;
    const avoir = ok(
      await c.call(api.salesDocuments.creditNote, {
        params: { id: wrong.id },
        body: { reason: 'CANCELLATION', returnsGoods: false },
      }),
    );
    const { number } = ok(await c.validate(avoir)).document;
    const { document } = ok(await c.validate(await invoice(bl.id)));
    expect(document).toMatchObject({
      settlementStatus: 'PAID',
      prepayments: [{ number, amount: '1190.0000', stampDuty: '0.0000' }],
    });
    expect(await receipts()).toHaveLength(1);
    expect(await account()).toMatchObject({ balance: '0.0000', total: '0.0000' });
  });

  it('is owed again when the check of its BL bounces, and its paper stays the same', async () => {
    const { c, deliver, invoice, account } = await shop();
    const check = {
      mode: 'CHECK',
      amount: '1190',
      reference: '0012345',
      instrument: { bankName: 'BNA Oran', issuedOn: '2026-06-15', dueDate: '2026-06-20' },
    };
    const { document: bl } = await deliver('10', check);
    const { document } = ok(await c.validate(await invoice(bl.id)));
    expect(document).toMatchObject({ settlementStatus: 'PAID', paymentTerms: 'CHECK' });
    const before = await paper(c, document.id);

    const [payment] = await c.read((tx) =>
      tx.partnerLedgerEntry.findMany({ where: { salesDocumentId: bl.id, kind: 'PAYMENT' } }),
    );
    await c.validating(async (tx, v) => {
      await w.deps.partners.ledger.releaseAllocations(tx, v, {
        creditEntryId: payment?.id ?? '',
        date: v.fiscalDate,
      });
    });
    const now = ok(await c.call(api.salesDocuments.get, { params: { id: document.id } }));
    expect(now).toMatchObject({ settlementStatus: 'UNPAID', settledAmount: '0.0000' });
    expect(await paper(c, document.id)).toEqual(before);
    expect(await account()).toMatchObject({ balance: '0.0000' });
  });
});
