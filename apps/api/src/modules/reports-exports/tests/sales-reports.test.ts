import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';
import { createSalesReports } from '../index.js';

const at = (day: string) => void (w.clock.now = new Date(`${day}T09:00:00.000Z`));
let w: World;
beforeAll(async () => void (w = await createWorld(({ db }) => [createSalesReports({ db })])));
afterAll(() => w.close());

const sales = async (c: Company, by = 'CLIENT', period = '2026-06') =>
  ok(await c.call(api.reports.sales, { query: { period, by } }));
const margins = async (c: Company, by = 'CLIENT', period = '2026-06') =>
  ok(await c.call(api.reports.margins, { query: { period, by } }));

/** Water costs 60 and sells for 100. */
async function trading() {
  const c = await w.company();
  const [client, other, water, juice] = [
    await c.client(),
    await c.client(),
    await c.product(),
    await c.product({ price: '50', cost: '40' }),
  ];
  const sell = async (
    day: string,
    clientId: string,
    lines: readonly Record<string, unknown>[],
    type: 'FACTURE' | 'BL' = 'FACTURE',
  ) => {
    at(day);
    return ok(await c.validate(await c.draft(type, clientId, lines))).document;
  };
  await sell('2026-05-10', client.id, [{ productId: water.id, quantity: '5' }]);
  // After the 15th: outside the days compared.
  await sell('2026-05-28', client.id, [{ productId: water.id, quantity: '90' }]);
  const invoice = await sell('2026-06-02', client.id, [{ productId: water.id, quantity: '10' }]);
  await sell('2026-06-15', other.id, [
    { productId: water.id, quantity: '2' },
    { productId: juice.id, quantity: '4', unitPriceHt: '30' },
  ]);
  const lineId = invoice.lines[0]?.id;
  const back = { reason: 'RETURN', returnsGoods: true, lines: [{ lineId, quantity: '4' }] };
  const avoir = await c.call(api.salesDocuments.creditNote, {
    params: { id: invoice.id },
    body: back,
  });
  ok(await c.validate(ok(avoir)));
  return { c, client, other, water, juice, sell };
}

describe('the sales report', () => {
  it('counts invoices less avoirs, and compares the same days', async () => {
    const { c, client, other, water, juice } = await trading();
    const report = await sales(c);
    expect(report).toMatchObject({
      range: { from: '2026-06-01', to: '2026-06-15' },
      previousRange: { from: '2026-05-01', to: '2026-05-15' },
      now: {
        turnover: '920.0000',
        turnoverTtc: '1094.8000',
        invoiced: '1320.0000',
        credited: '400.0000',
        invoices: 2,
        avoirs: 1,
        clients: 2,
      },
      previous: { turnover: '500.0000' },
      series: [
        { on: '2026-06-02', turnover: '1000.0000' },
        { on: '2026-06-15', turnover: '-80.0000' },
      ],
      others: null,
    });
    expect(report.months.slice(4, 7).map((m) => m.turnover)).toEqual([
      '9500.0000',
      '920.0000',
      '0.0000',
    ]);
    expect(report.rows).toMatchObject([
      { id: client.id, turnover: '600.0000', previousTurnover: '500.0000', invoices: 1 },
      { id: other.id, turnover: '320.0000', previousTurnover: '0.0000', invoices: 1 },
    ]);
    expect((await sales(c, 'PRODUCT')).rows).toMatchObject([
      { id: water.id, quantity: '8.0000', turnover: '800.0000' },
      { id: juice.id, quantity: '4.0000', turnover: '120.0000' },
    ]);
    // Each way of cutting it adds up to the same turnover.
    for (const by of ['FAMILY', 'REP', 'WAREHOUSE']) {
      const { rows } = await sales(c, by);
      expect(rows.map((row) => row.turnover)).toEqual(['920.0000']);
    }
    expect(JSON.stringify(report)).not.toMatch(/cost|margin/i);
  });

  it('shows deliveries still to be invoiced apart from the turnover', async () => {
    const { c, client, water, sell } = await trading();
    const bl = await sell('2026-06-15', client.id, [{ productId: water.id, quantity: '3' }], 'BL');
    expect(await sales(c)).toMatchObject({
      now: { turnover: '920.0000' },
      uninvoiced: { deliveries: 1, amount: '300.0000' },
    });
    const draft = await c.call(api.salesDocuments.convert, {
      params: { id: bl.id },
      body: { to: 'FACTURE' },
    });
    ok(await c.validate(ok(draft)));
    expect(await sales(c)).toMatchObject({
      now: { turnover: '1220.0000' },
      uninvoiced: { deliveries: 0, amount: '0.0000' },
    });
  });

  it('gives a year by month', async () => {
    const { c } = await trading();
    const report = await sales(c, 'CLIENT', '2026');
    expect(report.now.turnover).toBe('10420.0000');
    expect(report.series.map((point) => point.on)).toEqual(['2026-05', '2026-06']);
  });

  it('refuses a period that does not exist', async () => {
    const { c } = await trading();
    const answer = await c.call(api.reports.sales, { query: { period: '2026-13' } });
    expect(answer.status).toBe(400);
  });
});

describe('the margin report', () => {
  it('takes the cost of returned goods back and lists what was sold at a loss', async () => {
    const { c, client, other, water, juice } = await trading();
    const report = await margins(c);
    expect(report).toMatchObject({
      now: { turnover: '920.0000', cost: '640.0000', margin: '280.0000', rate: '30.43' },
      previous: { margin: '200.0000', rate: '40.00' },
      uncosted: { documents: 0, turnover: '0.0000' },
      belowCost: [{ loss: '40.0000' }],
    });
    expect(report.rows).toMatchObject([
      { id: client.id, margin: '240.0000', rate: '40.00', previousRate: '40.00' },
      { id: other.id, margin: '40.0000', rate: '12.50', previousRate: null },
    ]);
    expect((await margins(c, 'PRODUCT')).rows).toMatchObject([
      { id: water.id, margin: '320.0000' },
      { id: juice.id, margin: '-40.0000', rate: '-33.33' },
    ]);
  });

  it('charges bonus goods to the line that earned them', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const gift = await c.product({ price: '20', cost: '10' });
    at('2026-06-15');
    const rule = { productId: water.id, buyQuantity: '10', freeQuantity: '2' };
    const promotion = {
      code: 'CADEAU',
      nameFr: 'Deux offerts',
      kind: 'FREE_UNITS',
      startsOn: '2026-01-01',
      rules: [{ ...rule, freeProductId: gift.id, isRepeatable: true }],
    };
    ok(await c.call(api.promotions.create, { body: promotion }));
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '10' }]);
    const { document } = ok(await c.validate(draft));
    const { now, rows } = await margins(c, 'PRODUCT');
    expect(now.margin).toBe(document.marginTotal);
    expect(now).toMatchObject({ turnover: '1000.0000', cost: '620.0000', margin: '380.0000' });
    expect(rows.map((row) => [row.id, row.margin])).toEqual([[water.id, '380.0000']]);
  });

  it('leaves out a sale whose cost has not arrived, and says so', async () => {
    const { c } = await trading();
    // A van sale before the office has costed it.
    await w.t.sql('ALTER TABLE sales_documents DISABLE TRIGGER USER');
    await w.t.sql(
      `UPDATE sales_documents SET cost_total = NULL, margin_total = NULL
        WHERE tenant_id = $1 AND type = 'FACTURE' AND total_ht = 320`,
      [c.tenantId],
    );
    await w.t.sql('ALTER TABLE sales_documents ENABLE TRIGGER USER');
    expect(await margins(c)).toMatchObject({
      now: { turnover: '600.0000', margin: '240.0000', rate: '40.00' },
      uncosted: { documents: 1, turnover: '320.0000' },
      belowCost: [],
    });
  });

  it('reads the cost of a van sale from the stock movements that brought it', async () => {
    const { c, other, juice } = await trading();
    // The same sale as a van would have sent it: its lines carry no cost.
    const sale = `d.tenant_id = '${c.tenantId}' AND d.total_ht = 320`;
    await w.t.sql(`
      BEGIN;
      SET LOCAL session_replication_role = replica;
      INSERT INTO stock_movements (tenant_id, dossier_id, id, operation_id, line_no, warehouse_id,
             product_id, quantity, unit_cost, value, quantity_after, value_after, pmp_after,
             occurred_at, cost_of_id)
      SELECT m.tenant_id, m.dossier_id, gen_random_uuid(), m.operation_id, m.line_no + 100,
             m.warehouse_id, m.product_id, 0, m.unit_cost, m.value, m.quantity_after,
             m.value_after, m.pmp_after, m.occurred_at, m.id
        FROM stock_movements m JOIN sales_document_lines l ON l.id = m.sales_line_id
        JOIN sales_documents d ON d.id = l.document_id WHERE ${sale};
      UPDATE sales_document_lines l SET unit_cost = NULL
        FROM sales_documents d WHERE d.id = l.document_id AND ${sale};
      UPDATE sales_documents d SET channel = 'VAN' WHERE ${sale};
      COMMIT`);
    const report = await margins(c);
    expect(report.rows[1]).toMatchObject({ id: other.id, margin: '40.0000', cost: '280.0000' });
    expect(report.belowCost).toMatchObject([{ loss: '40.0000' }]);
    expect((await margins(c, 'PRODUCT')).rows[1]).toMatchObject({
      id: juice.id,
      margin: '-40.0000',
    });
  });

  it('opens only with the cost permission, and only on its own company', async () => {
    const { c } = await trading();
    const query = { period: '2026-06' };
    const rep = await c.person(['reports.sales.read']);
    expect((await rep.call(api.reports.margins, { query })).status).toBe(403);
    expect((await rep.call(api.reports.sales, { query })).status).toBe(200);
    const nobody = await c.person([]);
    expect((await nobody.call(api.reports.sales, { query })).status).toBe(403);

    const stranger = await w.company();
    expect(await margins(stranger)).toMatchObject({ now: { margin: '0.0000' }, rows: [] });
  });

  it('is absent without the wholesale core', async () => {
    const c = await w.company({ modules: { wholesale_core: false } });
    expect((await c.call(api.reports.sales, { query: { period: '2026-06' } })).status).toBe(404);
  });
});
