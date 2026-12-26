import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sales } from '../index.js';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';

let w: World;
let c: Company;
let cashboxId: string;
beforeAll(async () => {
  w = await createWorld();
  c = await w.company({ flags: { enable_check_portfolio: true } });
  cashboxId = await cashbox(c);
});
afterAll(() => w.close());

const cashbox = async (company: Company) =>
  ok(
    await company.call(api.treasuryAccounts.create, {
      body: { code: 'CAISSE', name: 'Caisse', kind: 'CASHBOX' },
    }),
  ).id;
const exposureOf = async (id: string) => ok(await c.call(api.clients.exposure, { params: { id } }));

describe('F9 with money', () => {
  it('writes the receipt and prints the stamp duty it charged', async () => {
    const [client, water] = [await c.client(), await c.product()];
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '10' }]);
    const parts = [{ mode: 'CASH', accountId: cashboxId, tendered: '1500.0000' }];
    const { document, receipts } = ok(await c.validate(draft, { body: { payment: { parts } } }));
    expect(document).toMatchObject({
      paymentTerms: 'CASH',
      settlementStatus: 'PAID',
      settledAmount: '1190.0000',
      totals: { ttc: '1190.0000', stampDuty: '12.0000', netPayable: '1202.0000' },
    });
    expect(receipts).toMatchObject([
      {
        mode: 'CASH',
        amount: '1190.0000',
        stampDuty: '12.0000',
        cashDue: '1202.0000',
        change: '298.0000',
      },
    ]);
    expect(await exposureOf(client.id)).toMatchObject({ total: '0.0000' });
  });

  it('counts a check against the credit until the bank pays it', async () => {
    const [client, water] = [await c.client(), await c.product()];
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '10' }]);
    const parts = [
      { mode: 'CASH', accountId: cashboxId, amount: '190.0000' },
      {
        mode: 'CHECK',
        amount: '1000.0000',
        reference: '0012345',
        instrument: { bankName: 'BNA Oran', issuedOn: '2026-06-15', dueDate: '2026-06-20' },
      },
    ];
    const { document, receipts } = ok(await c.validate(draft, { body: { payment: { parts } } }));
    expect(document).toMatchObject({ paymentTerms: 'MIXED', settlementStatus: 'PAID' });
    expect(receipts).toHaveLength(2);
    expect(await exposureOf(client.id)).toMatchObject({
      balance: '0.0000',
      checks: '1000.0000',
      total: '1000.0000',
    });
  });

  it('leaves nothing behind when the payment is refused', async () => {
    const [client, water] = [await c.client(), await c.product()];
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '1' }]);
    const pay = (part: object) => c.validate(draft, { body: { payment: { parts: [part] } } });
    const above = await pay({ mode: 'CASH', accountId: cashboxId, amount: '500' });
    expect(above.problem.fields?.[0]?.code).toBe('exceeds_total');
    const nowhere = await pay({ mode: 'CASH', accountId: client.id, amount: '119' });
    expect(nowhere.status).toBeGreaterThanOrEqual(400);
    const same = ok(await c.call(api.salesDocuments.get, { params: { id: draft.id } }));
    expect(same).toMatchObject({ status: 'DRAFT', number: null, version: draft.version });
    const cashier = await c.person(['sales.document.read', 'sales.document.validate']);
    const parts = [{ mode: 'CASH', accountId: cashboxId, amount: '119' }];
    const answer = await c.validate(draft, { body: { payment: { parts } } }, cashier);
    expect(answer.problem.code).toBe('auth.forbidden');
  });

  it('keeps money taken with a BL as an advance', async () => {
    const [client, water] = [await c.client(), await c.product()];
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '10' }]);
    const parts = [{ mode: 'CASH', accountId: cashboxId, amount: '1190' }];
    ok(await c.validate(draft, { body: { payment: { parts } } }));
    expect(await exposureOf(client.id)).toMatchObject({
      balance: '-1190.0000',
      uninvoiced: '1190.0000',
      total: '0.0000',
    });
    const statement = await c.call(api.clients.statement, {
      params: { id: client.id },
      query: { from: '2026-06-01', to: '2026-06-30' },
    });
    expect(ok(statement)).toMatchObject({
      closingBalance: '-1190.0000',
      uninvoicedDeliveries: '1190.0000',
      totalDue: '0.0000',
    });
  });
});

describe('for the closing and the verifier', () => {
  it('counts each document once, by its place in the chain', async () => {
    const own = await w.company();
    const [client, water] = [await own.client(), await own.product()];
    const sell = async (quantity: string) => {
      const lines = [{ productId: water.id, quantity }];
      return ok(await own.validate(await own.draft('FACTURE', client.id, lines))).document;
    };
    const [first, second] = [await sell('1'), await sell('2')];
    const avoir = ok(
      await own.call(api.salesDocuments.creditNote, {
        params: { id: second.id },
        body: { reason: 'CANCELLATION', returnsGoods: true },
      }),
    );
    const { document: last } = ok(await own.validate(avoir));
    const totals = await own.validating(async (tx, v) => {
      const range = (after?: string) => ({
        chainId: v.chainId,
        afterSequenceNo: BigInt(after ?? 0),
        throughSequenceNo: BigInt(last.integrity?.sequenceNo ?? 0),
      });
      return [
        await sales.totalsBetween(tx, v, range()),
        await sales.totalsBetween(tx, v, range(first.integrity?.sequenceNo)),
      ];
    });
    expect(totals[0]).toEqual({
      salesCount: 2,
      avoirCount: 1,
      salesHt: '300.0000',
      salesTva: '57.0000',
      salesTtc: '357.0000',
      avoirHt: '200.0000',
      avoirTva: '38.0000',
      avoirTtc: '238.0000',
      byRate: [{ tvaCode: 'TVA19', rate: '19.0000', baseHt: '100.0000', tva: '19.0000' }],
      numbers: [
        { documentType: 'FACTURE', first: 'FAC-2026-000001', last: 'FAC-2026-000002' },
        { documentType: 'AVOIR', first: 'AV-2026-000001', last: 'AV-2026-000001' },
      ],
    });
    expect(totals[1]).toMatchObject({ salesCount: 1, avoirCount: 1 });
  });

  it('passes the check of the whole chain', async () => {
    const { reports } = ok(await c.call(api.integrity.verify));
    expect(reports).toMatchObject([{ result: 'VALID', findings: [] }]);
    expect(reports[0]?.comparedTypes).toContain('SALES_DOCUMENT');
  });
});
