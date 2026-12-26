import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());

const authorise = (c: Company) =>
  w.t.sql(
    `UPDATE dossiers SET bl_authorization_no = 'DCW-16/118', bl_authorization_date = '2026-01-15'
      WHERE id = $1`,
    [c.dossierId],
  );

describe('Facture Récapitulative', () => {
  it('invoices the BLs of one client and one month, each on its own tax day', async () => {
    const c = await w.company();
    const [water, client] = [await c.product(), await c.client({ isRegular: true })];
    const deliver = async (day: string, quantity: string) => {
      w.clock.now = new Date(`${day}T09:00:00.000Z`);
      const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity }]);
      return ok(await c.validate(draft)).document;
    };
    await deliver('2026-06-16', '1');
    await deliver('2026-06-16', '2');
    await deliver('2026-06-25', '3');
    await deliver('2026-07-01', '50');

    w.clock.now = new Date('2026-07-02T09:00:00.000Z');
    const recap = (month: string) =>
      c.call(api.salesDocuments.recap, { body: { clientId: client.id, month } });
    expect((await recap('2026-07')).problem.code).toBe('sales.recap_month_open');
    expect((await recap('2026-06')).problem.code).toBe('sales.bl_authorization_missing');
    await authorise(c);
    const { items } = ok(
      await c.call(api.salesDocuments.recapCandidates, { query: { month: '2026-06' } }),
    );
    expect(items).toMatchObject([{ clientId: client.id, isRegular: true, totalTtc: '714.0000' }]);
    expect(items[0]?.deliveries).toHaveLength(3);

    const draft = ok(await recap('2026-06'));
    expect(draft).toMatchObject({
      invoiceKind: 'RECAPITULATIVE',
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      totalTtc: '714.0000',
    });
    // Validated the next morning, it takes that day.
    w.clock.now = new Date('2026-07-03T09:00:00.000Z');
    const { document } = ok(await c.validate(draft));
    expect(document.issueDate).toBe('2026-07-03');
    const taxes = await c.read((tx) =>
      tx.taxEntry.findMany({
        where: { sourceId: document.id },
        orderBy: { taxPointDate: 'asc' },
      }),
    );
    expect(
      taxes.map((e) => [e.taxPointDate.toISOString().slice(0, 10), e.taxAmount.toFixed(2)]),
    ).toEqual([
      ['2026-06-16', '57.00'],
      ['2026-06-25', '57.00'],
    ]);
    expect(ok(await c.call(api.clients.exposure, { params: { id: client.id } }))).toMatchObject({
      balance: '714.0000',
      uninvoiced: '5950.0000',
    });
    expect((await recap('2026-06')).problem.code).toBe('sales.recap_nothing_to_invoice');
  });

  it('keeps the discount of each BL on its own lines', async () => {
    const c = await w.company();
    await authorise(c);
    const client = await c.client({ isRegular: true });
    const [water, sugar] = [await c.product(), await c.product({ tvaCode: 'TVA9' })];
    w.clock.now = new Date('2026-06-16T09:00:00.000Z');
    const deliver = async (productId: string, more = {}) =>
      ok(await c.validate(await c.draft('BL', client.id, [{ productId, quantity: '7' }], more)))
        .document;
    const full = await deliver(sugar.id);
    const reduced = await deliver(water.id, { globalDiscountRate: '2.5' });

    w.clock.now = new Date('2026-07-02T09:00:00.000Z');
    const body = { clientId: client.id, month: '2026-06' };
    const draft = ok(await c.call(api.salesDocuments.recap, { body }));
    expect(draft.lines.map((line) => line.source?.number)).toEqual([full.number, reduced.number]);
    expect(draft.lines.map((line) => line.lineHt)).toEqual(
      [...full.lines, ...reduced.lines].map((line) => line.lineHt),
    );
    expect(draft.taxes.map((tax) => tax.tvaAmount)).toEqual(
      [...reduced.taxes, ...full.taxes].map((tax) => tax.tvaAmount),
    );
    const { document } = ok(await c.validate(draft));
    expect(Number(document.totalTtc)).toBeCloseTo(
      Number(full.totalTtc) + Number(reduced.totalTtc),
      4,
    );
    expect(ok(await c.call(api.clients.exposure, { params: { id: client.id } }))).toMatchObject({
      balance: document.totalTtc,
      uninvoiced: '0.0000',
    });
  });

  it('is only for repeat clients', async () => {
    const c = await w.company();
    await authorise(c);
    const client = await c.client();
    const answer = await c.call(api.salesDocuments.recap, {
      body: { clientId: client.id, month: '2026-05' },
    });
    expect(answer.problem.fields).toEqual([{ path: 'clientId', code: 'not_regular' }]);
  });
});
