import { api } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { customerBalanceOn } from '../../partners/index.js';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());

const opening = (c: Company, id: string, body: object) =>
  c.call(api.clients.setOpeningBalance, { params: { id }, body });

describe('client files', () => {
  it('keeps credit terms for those who may set them', async () => {
    const c = await w.company();
    const clerk = await c.person(['sales.client.read', 'sales.client.manage']);
    const body = { legalName: 'EURL Benali', kind: 'COMPANY' };
    const refused = await clerk.call(api.clients.create, {
      body: { ...body, creditLimit: '5000' },
    });
    expect(refused.problem.code).toBe('auth.forbidden');
    const client = ok(await clerk.call(api.clients.create, { body }));
    expect(client).toMatchObject({ code: 'C00001', creditLimit: '0.0000', isBlocked: false });
    expect(client.warnings.map((warning) => warning.field)).toContain('nif');

    const params = { id: client.id };
    const update = { version: client.version, creditLimit: '9000' };
    expect((await clerk.call(api.clients.update, { params, body: update })).status).toBe(403);
    const changed = ok(await c.call(api.clients.update, { params, body: update }));
    expect(changed.creditLimit).toBe('9000.0000');
    const late = await c.call(api.clients.update, { params, body: update });
    expect(late.problem.code).toBe('resource.version_conflict');
  });

  it('blocks a client, who then buys nothing until unblocked', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const params = { id: client.id };
    const blocked = ok(
      await c.call(api.clients.block, {
        params,
        body: { reason: 'Chèque impayé', version: client.version },
      }),
    );
    expect(blocked).toMatchObject({ isBlocked: true, blockedReason: 'Chèque impayé' });
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '1' }]);
    expect((await c.validate(draft)).problem.code).toBe('sales.client_blocked');
    const { items } = ok(await c.call(api.clients.list, { query: { state: 'BLOCKED' } }));
    expect(items.map((item) => item.id)).toEqual([client.id]);
    ok(await c.call(api.clients.unblock, { params, body: { version: blocked.version } }));
    ok(await c.validate(draft));
  });

  it('lists who still needs a check of RC and NIF, page by page', async () => {
    const c = await w.company();
    const [a, b] = [
      await c.client({ legalName: 'Alpha Distribution' }),
      await c.client({ legalName: 'Beta Distribution' }),
    ];
    for (const [kind, checkedValue] of [
      ['RC', a.rc],
      ['NIF', a.nif],
    ]) {
      ok(
        await c.call(api.clients.verify, {
          params: { id: a.id },
          body: { kind, checkedValue, status: 'VERIFIED', method: 'sidjilcom' },
        }),
      );
    }
    const due = async () =>
      ok(await c.call(api.clients.list, { query: { verification: 'DUE' } })).items.map((i) => i.id);
    expect(await due()).toEqual([b.id]);
    const file = ok(await c.call(api.clients.get, { params: { id: a.id } }));
    expect(file.verification).toEqual({ rc: 'VERIFIED', nif: 'VERIFIED' });
    // Another number was never checked.
    ok(
      await c.call(api.clients.update, {
        params: { id: a.id },
        body: { version: file.version, nif: '199931010099999' },
      }),
    );
    expect(await due()).toEqual([a.id, b.id]);

    const first = ok(await c.call(api.clients.list, { query: { limit: '1' } }));
    expect(first.items.map((item) => item.id)).toEqual([a.id]);
    const cursor = first.nextCursor ?? '';
    const next = ok(await c.call(api.clients.list, { query: { limit: '1', cursor } }));
    expect(next).toMatchObject({ items: [{ id: b.id }], nextCursor: null });
  });

  it('hides the clients of other customers', async () => {
    const [a, b] = [await w.company(), await w.company()];
    const client = await a.client();
    const params = { id: client.id };
    expect((await b.call(api.clients.get, { params })).status).toBe(404);
    expect(
      (
        await b.call(api.clients.statement, {
          params,
          query: { from: '2026-01-01', to: '2026-12-31' },
        })
      ).status,
    ).toBe(404);
    expect(ok(await b.call(api.receivables.aging)).items).toEqual([]);
  });
});

describe('what clients owe', () => {
  it('starts from the balance of the old software, once', async () => {
    const c = await w.company();
    const client = await c.client({ creditLimit: '100000' });
    const body = {
      amount: '45000',
      date: '2026-05-01',
      dueDate: '2026-05-10',
      reference: 'REPRISE',
    };
    const key = randomUUID();
    const input = { params: { id: client.id }, body, key };
    const exposure = ok(await c.call(api.clients.setOpeningBalance, input));
    expect(exposure).toMatchObject({ balance: '45000.0000', available: '55000.0000' });
    ok(await c.call(api.clients.setOpeningBalance, input));
    expect((await opening(c, client.id, body)).problem.code).toBe('resource.already_exists');
    const { items } = ok(await c.call(api.clients.openItems, { params: { id: client.id } }));
    expect(items).toMatchObject([
      { kind: 'OPENING', remaining: '45000.0000', dueDate: '2026-05-10', daysOverdue: 36 },
    ]);
    const archive = await c.call(api.clients.archive, {
      params: { id: client.id },
      body: { version: client.version },
    });
    expect(archive.problem.code).toBe('resource.in_use');
  });

  it('sorts debts by lateness, largest overdue first, in pages that add up', async () => {
    const c = await w.company();
    const owing = async (amount: string, dueDate: string) => {
      const client = await c.client();
      ok(await opening(c, client.id, { amount, date: '2026-01-01', dueDate }));
      return client.id;
    };
    // Today is 2026-06-15.
    const today = await owing('10', '2026-06-15');
    const month = await owing('200', '2026-05-16');
    const older = await owing('300', '2026-05-15');
    const third = await owing('400', '2026-03-17');
    const oldest = await owing('500', '2026-03-16');
    const credit = await owing('-50', '2026-06-15');
    const page = async (query: Record<string, string>) =>
      ok(await c.call(api.receivables.aging, { query }));

    const all = await page({ limit: '4' });
    expect(all.totals).toEqual({
      notDue: '10.0000',
      d0to30: '200.0000',
      d31to60: '300.0000',
      d61to90: '400.0000',
      over90: '500.0000',
      unallocated: '-50.0000',
      total: '1360.0000',
      uninvoicedDeliveries: '0.0000',
      totalDue: '1360.0000',
    });
    expect(all.items.map((row) => row.clientId)).toEqual([oldest, third, older, month]);
    const rest = await page({ limit: '4', cursor: all.nextCursor ?? '' });
    expect(new Set(rest.items.map((row) => row.clientId))).toEqual(new Set([today, credit]));
    expect(rest.nextCursor).toBeNull();
    expect((await page({ onlyOverdue: 'true' })).items).toHaveLength(4);
  });

  it('gives a statement whose running balance ends on what is owed', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    ok(await opening(c, client.id, { amount: '1000', date: '2026-05-01' }));
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '10' }]);
    const invoice = ok(await c.validate(draft)).document;
    const avoir = ok(
      await c.call(api.salesDocuments.creditNote, {
        params: { id: invoice.id },
        body: {
          reason: 'DISCOUNT',
          returnsGoods: false,
          lines: [{ lineId: invoice.lines[0]?.id, amountHt: '100' }],
        },
      }),
    );
    ok(await c.validate(avoir));
    const ask = (from: string, to: string) =>
      c.call(api.clients.statement, { params: { id: client.id }, query: { from, to } });
    const statement = ok(await ask('2026-06-01', '2026-06-30'));
    expect(statement).toMatchObject({
      openingBalance: '1000.0000',
      totalDebit: '1190.0000',
      totalCredit: '119.0000',
      closingBalance: '2071.0000',
      lines: [
        { kind: 'FACTURE', reference: invoice.number, balance: '2190.0000' },
        { kind: 'AVOIR', credit: '119.0000', balance: '2071.0000' },
      ],
    });
    const { buckets } = ok(await c.call(api.clients.aging, { params: { id: client.id } }));
    expect(buckets.total).toBe(statement.closingBalance);
    const onDay = (asOf: string) => c.read((tx) => customerBalanceOn(tx, c.context(), asOf));
    expect(await onDay('2026-06-14')).toBe('1000.0000');
    expect(await onDay('2026-06-15')).toBe(statement.closingBalance);
    expect((await ask('2026-06-30', '2026-06-01')).problem.fields).toEqual([
      { path: 'to', code: 'before_start' },
    ]);
  });
});

describe('deliveries that no invoice covers yet', () => {
  it('put a client on the list of debts, after the overdue ones and by amount', async () => {
    const c = await w.company();
    const [late, small, large] = [await c.client(), await c.client(), await c.client()];
    const water = await c.product();
    ok(await opening(c, late.id, { amount: '50', date: '2026-01-01', dueDate: '2026-01-01' }));
    const deliver = async (clientId: string, quantity: string) =>
      ok(await c.validate(await c.draft('BL', clientId, [{ productId: water.id, quantity }])));
    await deliver(small.id, '1');
    await deliver(large.id, '10');

    const page = async (query: Record<string, string>) =>
      ok(await c.call(api.receivables.aging, { query }));
    const first = await page({ limit: '2' });
    expect(first.totals).toMatchObject({
      total: '50.0000',
      uninvoicedDeliveries: '1309.0000',
      totalDue: '1359.0000',
    });
    expect(first.items).toMatchObject([
      { clientId: late.id, buckets: { totalDue: '50.0000' } },
      {
        clientId: large.id,
        oldestDueDate: null,
        buckets: { total: '0.0000', totalDue: '1190.0000' },
      },
    ]);
    const rest = await page({ limit: '2', cursor: first.nextCursor ?? '' });
    expect(rest).toMatchObject({ items: [{ clientId: small.id }], nextCursor: null });
    expect((await page({ onlyOverdue: 'true' })).items).toMatchObject([{ clientId: late.id }]);
  });

  it('count on a statement as they were on its last day', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const today = w.clock.now;
    const on = (day: string) => void (w.clock.now = new Date(`${day}T09:00:00.000Z`));
    const dueOn = async (to: string) => {
      const query = { from: '2026-06-01', to };
      const found = ok(await c.call(api.clients.statement, { params: { id: client.id }, query }));
      return [found.closingBalance, found.uninvoicedDeliveries, found.totalDue].map(Number);
    };
    const lines = [{ productId: water.id, quantity: '10' }];

    on('2026-06-16');
    const delivery = ok(await c.validate(await c.draft('BL', client.id, lines))).document;
    on('2026-07-10');
    const part = [{ lineId: delivery.lines[0]?.id, quantity: '4' }];
    const invoice = ok(
      await c.call(api.salesDocuments.convert, {
        params: { id: delivery.id },
        body: { to: 'FACTURE', lines: part },
      }),
    );
    ok(await c.validate(invoice));
    on('2026-08-10');
    const avoir = ok(
      await c.call(api.salesDocuments.creditNote, {
        params: { id: invoice.id },
        body: { reason: 'CANCELLATION', returnsGoods: false },
      }),
    );
    ok(await c.validate(avoir));
    // The last day is read from the account, the same day later on is worked out again.
    const live = await dueOn('2026-08-10');
    on('2026-09-01');

    expect(await dueOn('2026-06-15')).toEqual([0, 0, 0]);
    expect(await dueOn('2026-06-30')).toEqual([0, 1190, 1190]);
    expect(await dueOn('2026-07-31')).toEqual([476, 714, 1190]);
    expect(live).toEqual([0, 1190, 1190]);
    expect(await dueOn('2026-08-10')).toEqual(live);
    w.clock.now = today;
  });
});

describe('who follows a client', () => {
  it('puts the sales person of the client on each document, and on its avoir', async () => {
    const c = await w.company();
    const rep = async (code: string) => {
      const row = { id: randomUUID(), code, full_name: code };
      await w.t.insert('sales_reps', { tenant_id: c.tenantId, dossier_id: c.dossierId, ...row });
      return row.id;
    };
    const [amine, sara] = [await rep('AMINE'), await rep('SARA')];
    const [client, water] = [await c.client({ salesRepId: amine }), await c.product()];
    const lines = [{ productId: water.id, quantity: '1' }];
    expect((await c.draft('DEVIS', client.id, lines)).salesRepId).toBe(amine);
    const draft = await c.draft('BL', client.id, lines, { salesRepId: sara });
    const delivery = ok(await c.validate(draft)).document;
    const invoice = ok(
      await c.call(api.salesDocuments.convert, {
        params: { id: delivery.id },
        body: { to: 'FACTURE' },
      }),
    );
    expect(invoice.salesRepId).toBe(sara);
    ok(await c.validate(invoice));
    const avoir = ok(
      await c.call(api.salesDocuments.creditNote, {
        params: { id: invoice.id },
        body: { reason: 'CANCELLATION', returnsGoods: true },
      }),
    );
    expect(avoir.salesRepId).toBe(sara);
    const other = await w.company();
    const stranger = await other.call(api.clients.create, {
      body: { legalName: 'Client', salesRepId: amine },
    });
    expect(stranger.problem.fields).toEqual([{ path: 'salesRepId', code: 'unknown' }]);
  });
});
