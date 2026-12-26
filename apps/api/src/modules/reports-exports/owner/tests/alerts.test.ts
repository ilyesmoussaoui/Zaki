import { api, type AlertCode } from '@zaki/contracts';
import { alertText } from '@zaki/i18n';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { publishDomainEvent, publishEvent } from '../../../../platform/outbox/index.js';
import {
  alertsOf,
  cashbox,
  closeCashbox,
  createWorld,
  ok,
  sell,
  type Company,
  type World,
} from './harness.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());
beforeEach(() => w.at('2026-06-15T09:00:00Z'));

async function setRule(c: Company, code: AlertCode, change: object) {
  const rule = ok(await c.call(api.alertRules.list)).items.find((r) => r.code === code);
  if (!rule) throw new Error(`No rule ${code}`);
  const input = { params: { id: rule.id }, body: { version: rule.version, ...change } };
  return c.call(api.alertRules.update, input);
}

describe('what the owner is told about a sale', () => {
  it('a cancelled invoice, once', async () => {
    const c = await w.company();
    const [water, client] = [await c.product(), await c.client()];
    const line = { productId: water.id, quantity: '10' };
    const invoice = await sell(c, 'FACTURE', line, { clientId: client.id });
    const partial = await sell(c, 'FACTURE', line, { clientId: client.id });
    const credit = (id: string, body: object) =>
      c.call(api.salesDocuments.creditNote, { params: { id }, body });
    const cancel = ok(await credit(invoice.id, { reason: 'CANCELLATION', returnsGoods: true }));
    const { document: avoir } = ok(await c.validate(cancel));
    const lines = [{ lineId: partial.lines[0]?.id, quantity: '1' }];
    ok(
      await c.validate(
        ok(await credit(partial.id, { reason: 'RETURN', returnsGoods: true, lines })),
      ),
    );
    await w.settle();
    expect(await alertsOf(c)).toEqual([
      {
        code: 'VOIDED_SALE',
        documentId: avoir.id,
        documentType: 'AVOIR',
        number: avoir.number,
        corrects: invoice.number,
        partnerName: client.legalName,
        ttc: '1190.0000',
        by: expect.any(String),
      },
    ]);
  });

  it('a delivery under its cost, bonus goods included, and not again on its invoice', async () => {
    const c = await w.company();
    const [water, gift] = [await c.product(), await c.product({ nameFr: 'Jus' })];
    const at = (unitPriceHt: string) => ({ productId: water.id, quantity: '10', unitPriceHt });
    const good = await sell(c, 'BL', at('60'));
    const bad = await sell(c, 'BL', at('55.5'));
    ok(
      await c.validate(
        ok(
          await c.call(api.salesDocuments.convert, {
            params: { id: bad.id },
            body: { to: 'FACTURE' },
          }),
        ),
      ),
    );
    await sell(c, 'FACTURE', { productId: gift.id, quantity: '1', unitPriceHt: '0' });
    await w.settle();
    const alerts = await alertsOf(c);
    expect(alerts.map((a) => a.code)).toEqual(['BELOW_COST', 'BELOW_COST']);
    expect(alerts[0]).toMatchObject({ documentType: 'FACTURE', loss: '60.0000' });
    expect(alerts[1]).toMatchObject({ number: bad.number, count: 1, loss: '45.0000' });
    expect(alerts.map((a) => a.documentId)).not.toContain(good.id);
    // A person who may not see costs does not learn that there was a loss.
    const reader = await c.person(['owner.alert.read']);
    expect(ok(await reader.call(api.ownerAlerts.list)).items).toEqual([]);
  });

  it('a sale that a supervisor let through above the credit limit', async () => {
    const c = await w.company({ flags: { hard_block_credit_limit: true } });
    const [water, client] = [await c.product(), await c.client({ creditLimit: '100' })];
    const seller = await c.person([
      ...(['sales.client.read', 'sales.document.read'] as const),
      ...(['sales.document.draft', 'sales.document.validate'] as const),
    ]);
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '10' }]);
    const refusal = await c.validate(draft, {}, seller);
    const pin = await c.approve(refusal, draft.id, seller.userId);
    ok(await c.validate(draft, { approvals: [pin] }, seller));
    await w.settle();
    expect(await alertsOf(c)).toMatchObject([
      { code: 'CREDIT_OVERRIDE', documentType: 'BL', ttc: '1190.0000' },
    ]);
  });

  it('nothing under the amount the owner chose, and nothing for a rule that is off', async () => {
    const c = await w.company();
    const water = await c.product();
    ok(await setRule(c, 'BELOW_COST', { threshold: '100' }));
    const cheap = (quantity: string) => ({ productId: water.id, quantity, unitPriceHt: '50' });
    await sell(c, 'BL', cheap('9'));
    await w.settle();
    expect(await alertsOf(c)).toEqual([]);
    await sell(c, 'BL', cheap('10'));
    await w.settle();
    expect(await alertsOf(c)).toHaveLength(1);
    ok(await setRule(c, 'BELOW_COST', { isActive: false }));
    await sell(c, 'BL', cheap('10'));
    await w.settle();
    expect(await alertsOf(c)).toHaveLength(1);
  });
});

describe('what the owner is told about money', () => {
  it('a check that bounces, each time', async () => {
    const c = await w.company({ flags: { enable_check_portfolio: true } });
    const client = await c.client();
    const bank = ok(
      await c.call(api.treasuryAccounts.create, {
        body: { code: 'BNA', name: 'BNA', kind: 'BANK' },
      }),
    );
    const instrument = { bankName: 'BNA Oran', issuedOn: '2026-06-01', dueDate: '2026-06-10' };
    const parts = [{ mode: 'CHECK', amount: '5000', reference: '0012345', instrument }];
    ok(await c.call(api.payments.receive, { body: { partnerId: client.id, parts } }));
    let [check] = ok(await c.call(api.checks.list)).items;
    for (let time = 1; time <= 2; time += 1) {
      const { items } = ok(
        await c.call(api.checks.deposit, {
          body: {
            accountId: bank.id,
            slipNo: 'B1',
            checks: [{ id: check?.id, version: check?.version }],
          },
        }),
      );
      check = ok(
        await c.call(api.checks.bounce, {
          params: { id: check?.id ?? '' },
          body: { version: items[0]?.version, reason: 'Sans provision' },
        }),
      );
    }
    await w.settle();
    const told = await alertsOf(c);
    expect(told).toHaveLength(2);
    expect(told[0]).toMatchObject({
      ...{ code: 'BOUNCED_CHECK', number: '0012345', amount: '5000.0000' },
      partnerName: client.legalName,
    });
  });

  it('missing cash, and the digest with the last closing of the day', async () => {
    const c = await w.company();
    const water = await c.product();
    const [first, second] = [await cashbox(c, 'A'), await cashbox(c, 'B')];
    const line = { productId: water.id, quantity: '100' };
    await sell(c, 'FACTURE', line, { cashboxId: first });
    await sell(c, 'FACTURE', line, { cashboxId: second });
    await closeCashbox(c, first, 500);
    await w.settle();
    expect(await alertsOf(c)).toMatchObject([
      { code: 'CASH_DIFFERENCE', accountName: 'Caisse A', difference: '-500.0000' },
    ]);
    await closeCashbox(c, second);
    await w.settle();
    const [digest] = await alertsOf(c);
    expect(digest).toMatchObject({
      ...{ code: 'DAILY_DIGEST', date: '2026-06-15', ttc: '23800.0000', invoices: 2 },
      ...{ margin: '8000.0000', marginRate: '40.0000', alerts: 1, notClosed: [] },
    });
    // The hour passes: it was sent already.
    w.at('2026-06-15T21:00:00Z');
    await w.watch();
    expect(await alertsOf(c)).toHaveLength(2);
  });

  it('cash missing from a van that the office counted, but not its centimes', async () => {
    const c = await w.company();
    const told = async (difference: string, isRounding: boolean) => {
      await w.db.withTenant(c, (tx) =>
        publishDomainEvent(tx, {
          tenantId: c.tenantId,
          dossierId: c.dossierId,
          type: 'treasury.cash.counted.v1',
          aggregateType: 'treasury_transaction',
          aggregateId: randomUUID(),
          payload: {
            ...{ date: '2026-06-15', number: 'T-1', label: 'Écart de caisse de la tournée T-1' },
            ...{ accountName: 'Caisse V01', counted: '3000.0000', difference, isRounding },
          },
        }),
      );
      await w.settle();
      return alertsOf(c);
    };
    expect(await told('0.1600', true)).toEqual([]);
    expect(await told('-700.0000', false)).toMatchObject([
      { code: 'CASH_DIFFERENCE', accountName: 'Caisse V01', difference: '-700.0000' },
    ]);
  });

  it('the digest at the chosen hour when a cashbox stays open, and none on a day off', async () => {
    const c = await w.company();
    const water = await c.product();
    ok(await setRule(c, 'DAILY_DIGEST', { sendAt: '19:00' }));
    await sell(
      c,
      'FACTURE',
      { productId: water.id, quantity: '10' },
      { cashboxId: await cashbox(c) },
    );
    w.at('2026-06-15T17:59:00Z');
    await w.watch();
    expect(await alertsOf(c)).toEqual([]);
    w.at('2026-06-15T18:00:00Z');
    await w.watch();
    await w.watch();
    expect(await alertsOf(c)).toMatchObject([
      { code: 'DAILY_DIGEST', notClosed: ['Caisse CAISSE'], invoices: 1 },
    ]);
    w.at('2026-06-16T20:00:00Z');
    await w.watch();
    expect(await alertsOf(c)).toHaveLength(1);
  });

  it('last night’s digest in the morning, when the server was off', async () => {
    const c = await w.company();
    const water = await c.product();
    ok(await c.call(api.alertRules.list));
    await sell(c, 'BL', { productId: water.id, quantity: '10' });
    w.at('2026-06-16T06:00:00Z');
    await w.watch();
    expect(await alertsOf(c)).toMatchObject([{ code: 'DAILY_DIGEST', date: '2026-06-15' }]);
  });
});

describe('each morning', () => {
  it('lists low stock when something is new, and again after a week', async () => {
    const c = await w.company();
    const [first, second] = [
      await c.product({ stock: '100', minStock: '90', nameFr: 'Eau' }),
      await c.product({ stock: '100', minStock: '90', nameFr: 'Jus' }),
    ];
    const low = async () =>
      (await alertsOf(c)).flatMap((a) =>
        a.code === 'LOW_STOCK' ? [(a.products as { name: string }[]).map((p) => p.name)] : [],
      );
    await sell(c, 'BL', { productId: first.id, quantity: '20' });
    w.at('2026-06-16T06:59:00Z');
    await w.watch();
    expect(await low()).toEqual([]);
    w.at('2026-06-16T07:00:00Z');
    await w.watch();
    await w.watch();
    expect(await low()).toEqual([['Eau']]);
    w.at('2026-06-17T07:00:00Z');
    await w.watch();
    expect(await low()).toHaveLength(1);
    await sell(c, 'BL', { productId: second.id, quantity: '20' });
    w.at('2026-06-18T07:00:00Z');
    await w.watch();
    expect((await low())[0]).toEqual(['Jus', 'Eau']);
    w.at('2026-06-25T07:00:00Z');
    await w.watch();
    expect(await low()).toHaveLength(3);
  });
});

describe('the module', () => {
  it('sees nothing while it is off, and does not tell it later', async () => {
    const c = await w.company({ modules: { owner_alerts: false } });
    const water = await c.product();
    await sell(c, 'BL', { productId: water.id, quantity: '10', unitPriceHt: '1' });
    await w.settle();
    w.at('2026-06-15T21:00:00Z');
    await w.watch();
    w.rights.set(c.tenantId, {});
    w.at('2026-06-16T06:00:00Z');
    await w.watch();
    expect(await alertsOf(c)).toEqual([]);
  });

  it('repeats a broken seal once a day only', async () => {
    const c = await w.company();
    const broken = () =>
      w.db.withTenant(c, (tx) =>
        publishEvent(tx, {
          tenantId: c.tenantId,
          dossierId: c.dossierId,
          type: 'audit.chain.broken.v1',
          aggregateType: 'chain_verification',
          aggregateId: c.dossierId,
          payload: { chainId: c.dossierId, findings: 2, firstBrokenSequenceNo: '4' },
        }),
      );
    await broken();
    await broken();
    await w.settle();
    expect(await alertsOf(c)).toEqual([{ code: 'INTEGRITY', findings: 2 }]);
  });

  it('refuses a setting that the rule does not have, and an old version', async () => {
    const c = await w.company();
    expect((await setRule(c, 'LOW_STOCK', { sendAt: '10:00' })).status).toBe(400);
    expect((await setRule(c, 'LOW_STOCK', { version: 9 })).status).toBe(409);
  });
});

describe('the words', () => {
  it('say the same thing in French and in Arabic', () => {
    const facts = {
      code: 'CASH_DIFFERENCE',
      data: {
        ...{ accountName: 'Caisse 1', date: '2026-06-15' },
        ...{ counted: '11400.0000', difference: '-500.0000' },
      },
    } as const;
    expect(alertText(facts, 'fr')).toEqual({
      title: 'Il manque 500,00 DA en caisse',
      lines: ['Caisse 1, comptage du 15/06/2026', 'Compté : 11\u00a0400,00 DA'],
    });
    expect(alertText(facts, 'ar').title).toContain('ينقص');
  });
});
