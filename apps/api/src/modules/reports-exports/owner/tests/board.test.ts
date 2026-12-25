import { api, type PermissionKey } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cashbox, closeCashbox, createWorld, ok, sell, type World } from './harness.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());

const board = async (who: { call: Awaited<ReturnType<World['company']>>['call'] }) =>
  ok(await who.call(api.ownerDashboard.get));

describe('the owner’s day', () => {
  it('counts invoices less avoirs, and the margin once the cost is known', async () => {
    const c = await w.company();
    const water = await c.product();
    const box = await cashbox(c);
    const line = { productId: water.id, quantity: '100' };
    await sell(c, 'FACTURE', line, { cashboxId: box });
    const second = await sell(c, 'FACTURE', { ...line, quantity: '10' });
    const back = ok(
      await c.call(api.salesDocuments.creditNote, {
        params: { id: second.id },
        body: { reason: 'RETURN', returnsGoods: true },
      }),
    );
    ok(await c.validate(back));
    await sell(c, 'BL', { ...line, quantity: '5' });

    const seen = await board(c);
    expect(seen.sales).toEqual({
      ...{ ttc: '11900.0000', ht: '10000.0000', invoices: 2, avoirs: 1, avoirsTtc: '1190.0000' },
      deliveredTtc: '595.0000',
      margin: { amount: '4000.0000', rate: '40.0000', waiting: 0 },
    });
    expect(seen.days).toHaveLength(14);
    expect(seen.days.at(-1)).toEqual({ date: '2026-06-15', ttc: '11900.0000' });
    expect(seen.days[0]).toEqual({ date: '2026-06-02', ttc: '0.0000' });
    // Stamp duty is in the cashbox, but it is not a payment of the client.
    expect(seen.collected.total).toBe(seen.collected.cash);
    expect(seen.holdings.cash).toBe(seen.collected.cash);
    expect(seen.closings).toMatchObject([
      { name: 'Caisse CAISSE', state: 'OPEN', difference: null, since: '2026-06-15' },
    ]);
    // The check portfolio and lots are options this company does not have.
    expect(seen.collected).not.toHaveProperty('checks');
    expect(seen.holdings).not.toHaveProperty('checks');
  });

  it('ages what clients owe, and names the worst first', async () => {
    const c = await w.company();
    const water = await c.product();
    const line = { productId: water.id, quantity: '1' };
    const [late, later] = [await c.client({ wilayaCode: '31' }), await c.client()];
    w.at('2026-03-01T09:00:00Z');
    await sell(c, 'FACTURE', { ...line, quantity: '10' }, { clientId: later.id });
    w.at('2026-06-01T09:00:00Z');
    await sell(c, 'FACTURE', { ...line, quantity: '100' }, { clientId: late.id });
    w.at('2026-06-15T09:00:00Z');
    await sell(c, 'FACTURE', line);
    const { receivables } = await board(c);
    expect(receivables).toMatchObject({
      ...{ total: '13209.0000', overdue: '13090.0000', notDue: '119.0000' },
      ...{ d0to30: '11900.0000', over90: '1190.0000' },
    });
    expect(receivables.debtors).toMatchObject([
      { clientId: late.id, wilayaCode: '31', overdue: '11900.0000', daysLate: 14 },
      { clientId: later.id, wilayaCode: null, overdue: '1190.0000', daysLate: 106 },
    ]);
  });

  it('says how many days of sales are left in stock', async () => {
    const c = await w.company();
    const low = await c.product({ stock: '100', minStock: '60' });
    await c.product({ stock: '10', minStock: '20', nameFr: 'Jamais vendu' });
    await c.product({ stock: '100', minStock: '20' });
    await sell(c, 'BL', { productId: low.id, quantity: '60' });
    const { lowStock } = await board(c);
    expect(lowStock).toMatchObject({
      count: 2,
      items: [
        { productId: low.id, onHand: '40.0000', minimum: '60.0000', daysLeft: 20 },
        { name: 'Jamais vendu', daysLeft: null },
      ],
    });
  });

  it('shows the lots that expire, by distance, valued at cost', async () => {
    const c = await w.company();
    const water = await c.product({ stock: '10' });
    const tenant = { tenant_id: c.tenantId, dossier_id: c.dossierId };
    for (const [number, expiry] of [
      ['A', '2026-06-10'],
      ['B', '2026-07-01'],
      ['C', '2026-08-30'],
      ['D', '2027-08-30'],
    ]) {
      const lotId = randomUUID();
      const lot = { id: lotId, product_id: water.id, lot_number: number, expiry_date: expiry };
      await w.t.insert('product_lots', { ...tenant, ...lot });
      await w.t.insert('stock_levels', {
        ...tenant,
        ...{ id: randomUUID(), warehouse_id: c.depotId, product_id: water.id, lot_id: lotId },
        quantity_on_hand: '5',
      });
    }
    const empty = { count: 0, value: '0.0000' };
    const one = { count: 1, value: '300.0000' };
    expect((await board(c)).lots).toEqual({ expired: one, d30: one, d60: empty, d90: one });
  });

  it('lists payments to suppliers for a week, late ones included', async () => {
    const c = await w.company();
    const supplierId = randomUUID();
    const base = { tenant_id: c.tenantId, legal_name: 'SPA Source', code: 'F1' };
    await w.t.insert('partners', { ...base, id: supplierId, is_supplier: true });
    const instalments = [
      { dueDate: '2026-06-10', amount: '100' },
      { dueDate: '2026-06-22', amount: '50' },
      { dueDate: '2026-06-23', amount: '7' },
    ];
    const body = { partnerId: supplierId, instalments };
    ok(await c.call(api.paymentSchedules.create, { body }));
    const { toPay } = await board(c);
    expect(toPay).toMatchObject({ total: '150.0000', count: 2 });
    expect(toPay.items[0]).toMatchObject({ supplier: { name: 'SPA Source' }, amount: '100.0000' });
  });

  it('follows cashboxes until they are closed', async () => {
    const c = await w.company();
    const water = await c.product();
    const line = { productId: water.id, quantity: '100' };
    const [first, second] = [await cashbox(c, 'A'), await cashbox(c, 'B')];
    await cashbox(c, 'UNUSED');
    w.at('2026-06-14T09:00:00Z');
    await sell(c, 'FACTURE', line, { cashboxId: second });
    w.at('2026-06-15T09:00:00Z');
    await sell(c, 'FACTURE', line, { cashboxId: first });
    await closeCashbox(c, first, 20);
    expect((await board(c)).closings).toMatchObject([
      { accountId: first, state: 'CLOSED', difference: '-20.0000', since: null },
      { accountId: second, state: 'LATE', difference: null, since: '2026-06-14' },
    ]);
  });
});

describe('who sees what', () => {
  const READ: PermissionKey[] = ['owner.dashboard.read'];

  it('hides costs and alerts from a person without the permission', async () => {
    const c = await w.company();
    await c.product();
    const reader = await c.person(READ);
    const seen = await board(reader);
    expect(seen.sales).not.toHaveProperty('margin');
    expect(seen.lots?.d30).toEqual({ count: 0 });
    expect(seen).not.toHaveProperty('alerts');
    expect((await reader.call(api.ownerAlerts.list)).status).toBe(403);
    expect((await (await c.person([])).call(api.ownerDashboard.get)).status).toBe(403);
  });

  it('answers 404 everywhere when the module is off, and nothing was lost when it comes back', async () => {
    const c = await w.company();
    const rule = ok(await c.call(api.alertRules.list)).items.find((r) => r.sendAt !== null);
    ok(
      await c.call(api.alertRules.update, {
        params: { id: rule?.id ?? '' },
        body: { version: rule?.version, sendAt: '19:00' },
      }),
    );
    const before = ok(await c.call(api.alertRules.list));
    w.rights.set(c.tenantId, { modules: { owner_alerts: false } });
    const id = randomUUID();
    const areas = [api.ownerDashboard, api.ownerAlerts, api.alertRules, api.alertChannels];
    for (const endpoint of areas.flatMap((area) => Object.values(area))) {
      const answer = await c.call(endpoint, { params: { id }, body: {} });
      expect([endpoint.id, answer.status]).toEqual([endpoint.id, 404]);
    }
    w.rights.set(c.tenantId, {});
    expect(ok(await c.call(api.alertRules.list))).toEqual(before);
  });

  it('leaves lots out with their module, and shows checks with their option', async () => {
    const c = await w.company({
      modules: { batch_fefo: false },
      flags: { enable_check_portfolio: true },
    });
    const seen = await board(c);
    expect(seen).not.toHaveProperty('lots');
    expect(seen.holdings.checks).toBe('0.0000');
    const codes = ok(await c.call(api.alertRules.list)).items.map((r) => r.code);
    expect(codes).toContain('BOUNCED_CHECK');
    expect(codes).not.toContain('EXPIRING_LOT');
  });

  it('never mixes two customers', async () => {
    const [a, b] = [await w.company(), await w.company()];
    const water = await a.product();
    await sell(a, 'FACTURE', { productId: water.id, quantity: '10' });
    expect((await board(b)).sales.ttc).toBe('0.0000');
    expect((await board(a)).sales.ttc).toBe('1190.0000');
  });
});
