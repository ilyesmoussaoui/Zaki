import { api } from '@zaki/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkPortfolioPreflight } from '../index.js';
import { createWorld, type World } from './harness.js';

let w: World;
let bank: string;
let client: string;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w.close());
beforeEach(async () => {
  await w.reset();
  bank = (await w.account('BANK', 'BNA', '1000')).id;
  client = await w.partner('CUSTOMER');
});

async function takeCheck(amount: string, reference = '0001234') {
  const instrument = { bankName: 'CPA', issuedOn: '2027-03-09', dueDate: '2027-03-25' };
  await w.ok(api.payments.receive, {
    body: { partnerId: client, parts: [{ mode: 'CHECK', reference, amount, instrument }] },
  });
  const { items } = await w.ok(api.checks.list, { query: { q: reference } });
  const [check] = items;
  if (!check) throw new Error('The check is not in the portfolio');
  return check;
}
type Versioned = { readonly id: string; readonly version: number };
const deposit = (...checks: Versioned[]) =>
  w.ok(api.checks.deposit, {
    body: {
      accountId: bank,
      slipNo: 'B-12',
      checks: checks.map(({ id, version }) => ({ id, version })),
    },
  });
const step = (name: 'clear' | 'bounce' | 'endorse' | 'giveBack' | 'cancel') => {
  return (check: Versioned, body: object = {}) =>
    w.call(api.checks[name], {
      params: { id: check.id },
      body: { version: check.version, ...body },
    });
};
const [clear, bounce, endorse] = [step('clear'), step('bounce'), step('endorse')];
const unpaid = { reason: 'Provision insuffisante' };
const portfolio = async () => {
  const { items } = await w.ok(api.treasuryAccounts.list, { query: { kind: 'CHECK_PORTFOLIO' } });
  return items[0]?.balance;
};
const deposited = async (check: Versioned) => {
  const [item] = (await deposit(check)).items;
  if (!item) throw new Error('Nothing was deposited');
  return item;
};

describe('a client check', () => {
  it('settles the invoice at once but counts as exposure until the bank pays', async () => {
    await w.invoice('CUSTOMER', client, '40000', 'F1');
    const check = await takeCheck('40000');
    expect(check).toMatchObject({ status: 'RECU', settles: [{ reference: 'F1' }] });
    expect(await w.owed(client)).toEqual({});
    expect(await w.exposure(client)).toMatchObject({
      balance: '0.0000',
      checksInPortfolio: '40000.0000',
    });
    const atBank = await deposited(check);
    expect([atBank.status, await portfolio()]).toEqual(['REMIS_EN_BANQUE', '40000.0000']);
    const { body } = await clear(atBank);
    expect([body.status, body.nextStatuses, body.events.length]).toEqual(['ENCAISSE', [], 3]);
    expect([await portfolio(), await w.balanceOf(bank)]).toEqual(['0.0000', '41000.0000']);
    expect((await w.exposure(client)).exposure).toBe('0.0000');
    await w.verifyBooks();
  });

  it('that bounces brings each debt back with its due date, flags the client and costs a fee', async () => {
    await w.invoice('CUSTOMER', client, '30000', 'F1', '2027-03-05');
    await w.invoice('CUSTOMER', client, '20000', 'F2', '2027-04-30');
    const atBank = await deposited(await takeCheck('40000'));
    expect(await w.owed(client)).toEqual({ F2: '10000.0000' });

    const { body } = await bounce(atBank, { ...unpaid, bankFee: '500' });
    expect(body).toMatchObject({ status: 'IMPAYE', bouncedCount: 1 });
    expect(body.events.at(-1)).toMatchObject({ reason: unpaid.reason, bankFee: '500.0000' });
    expect((await w.openItems(client)).items).toMatchObject([
      { reference: 'F1', left: '30000.0000', dueDate: '2027-03-05', overdueDays: 5 },
      { reference: 'F2', left: '20000.0000', dueDate: '2027-04-30' },
    ]);
    expect(await w.exposure(client)).toMatchObject({
      balance: '50000.0000',
      checksInPortfolio: '0.0000',
    });
    expect([await portfolio(), await w.balanceOf(bank)]).toEqual(['0.0000', '500.0000']);
    expect(w.flagged).toEqual([client]);
    // What it had settled is still shown.
    expect(body.settles.map((s) => s.reference)).toEqual(['F1', 'F2']);
    const quote = await w.ok(api.payments.quoteReceipt, {
      body: {
        partnerId: client,
        parts: [{ mode: 'BANK_TRANSFER', reference: 'V', accountId: bank, amount: '1' }],
      },
    });
    expect(quote.warnings).toEqual([{ code: 'BOUNCED_CHECK_CLIENT' }]);
    await w.verifyBooks();
  });

  it('presented again and paid settles what is still open', async () => {
    await w.invoice('CUSTOMER', client, '30000', 'F1');
    const { body: bounced } = await bounce(await deposited(await takeCheck('30000')), unpaid);
    // Meanwhile the client paid a part another way.
    await w.ok(api.payments.receive, {
      body: {
        partnerId: client,
        parts: [{ mode: 'BANK_TRANSFER', reference: 'V1', accountId: bank, amount: '12000' }],
      },
    });
    const again = await deposited(bounced);
    const { body } = await clear(again);
    expect(body.status).toBe('ENCAISSE');
    expect(await w.openItems(client)).toMatchObject({ items: [], unallocatedCredit: '12000.0000' });
    expect(await w.balanceOf(bank)).toBe('43000.0000');
    expect((await w.exposure(client)).checksInPortfolio).toBe('0.0000');
    await w.verifyBooks();
  });

  it('can bounce twice, and the money moves only once', async () => {
    await w.invoice('CUSTOMER', client, '30000', 'F1');
    const { body: once } = await bounce(await deposited(await takeCheck('30000')), unpaid);
    const { body: twice } = await bounce(await deposited(once), unpaid);
    expect(twice.bouncedCount).toBe(2);
    expect(await w.owed(client)).toEqual({ F1: '30000.0000' });
    expect(await portfolio()).toBe('0.0000');
    const { body: returned } = await step('giveBack')(twice, { reason: 'Rendu au client' });
    expect(returned.status).toBe('RESTITUE');
    expect(await w.owed(client)).toEqual({ F1: '30000.0000' });
  });

  it('given to a supplier settles both, and a refusal reopens both', async () => {
    const supplier = await w.partner('SUPPLIER');
    await w.invoice('CUSTOMER', client, '30000', 'F1');
    await w.invoice('SUPPLIER', supplier, '25000', 'FA-1');
    const { body: given } = await endorse(await takeCheck('30000'), { supplierId: supplier });
    expect(given).toMatchObject({ status: 'ENDOSSE', endorsedTo: { id: supplier } });
    expect(await w.openItems(supplier, 'SUPPLIER')).toMatchObject({
      items: [],
      unallocatedCredit: '5000.0000',
    });
    expect(await portfolio()).toBe('0.0000');

    await bounce(given, unpaid);
    expect(await w.owed(client)).toEqual({ F1: '30000.0000' });
    expect(await w.openItems(supplier, 'SUPPLIER')).toMatchObject({
      items: [{ reference: 'FA-1', left: '25000.0000' }],
      unallocatedCredit: '0.0000',
    });
    expect(await portfolio()).toBe('0.0000');
    await w.verifyBooks();
  });

  it('entered by mistake is cancelled in the portfolio, not among the payments', async () => {
    await w.invoice('CUSTOMER', client, '30000', 'F1');
    const check = await takeCheck('30000');
    const params = { id: check.paymentId ?? '' };
    const reason = { reason: 'Erreur de saisie' };
    const wrongPlace = await w.call(api.payments.reverse, { params, body: reason });
    expect(wrongPlace.code).toBe('resource.invalid_state');
    const { body } = await step('cancel')(check, reason);
    expect(body.status).toBe('ANNULE');
    expect(await w.owed(client)).toEqual({ F1: '30000.0000' });
    expect((await w.exposure(client)).checksInPortfolio).toBe('0.0000');
    expect(w.flagged).toEqual([]);
  });

  it('refuses a step out of order, a stale version and a date that makes no sense', async () => {
    const check = await takeCheck('1000');
    expect((await clear(check)).code).toBe('resource.invalid_state');
    const atBank = await deposited(check);
    expect((await clear(check)).code).toBe('resource.version_conflict');
    const field = async (date: string) => (await clear(atBank, { date })).problem.fields?.[0]?.code;
    expect(await field('2027-03-11')).toBe('in_future');
    expect(await field('2027-03-01')).toBe('before_last_step');
    const batch = await w.call(api.checks.deposit, {
      body: { accountId: bank, slipNo: 'B', checks: [{ id: atBank.id, version: atBank.version }] },
    });
    expect(batch.code).toBe('resource.invalid_state');
  });
});

it('follows a check that we gave to a supplier', async () => {
  const supplier = await w.partner('SUPPLIER');
  await w.invoice('SUPPLIER', supplier, '700', 'FA-1');
  const instrument = { bankName: 'BNA', issuedOn: '2027-03-10', dueDate: '2027-03-10' };
  await w.ok(api.payments.paySupplier, {
    body: {
      partnerId: supplier,
      parts: [{ mode: 'CHECK', reference: '777', accountId: bank, amount: '700', instrument }],
    },
  });
  expect(await w.balanceOf(bank)).toBe('300.0000');
  const { items } = await w.ok(api.checks.list, { query: { direction: 'ISSUED' } });
  const [ours] = items;
  if (!ours) throw new Error('The check is missing');
  await bounce(ours, unpaid);
  expect(await w.balanceOf(bank)).toBe('1000.0000');
  expect(await w.owed(supplier, 'SUPPLIER')).toEqual({ 'FA-1': '700.0000' });
  expect(w.flagged).toEqual([]);
});

it('counts the checks of each status, and those cashed this month', async () => {
  await takeCheck('1000', '1');
  await clear(await deposited(await takeCheck('2000', '2')));
  await deposited(await takeCheck('3000', '3'));
  const { items } = await w.ok(api.checks.summary);
  const shown = items.filter((i) => i.count > 0).map((i) => [i.status, i.count, i.amount]);
  expect(shown).toEqual([
    ['RECU', 1, '1000.0000'],
    ['REMIS_EN_BANQUE', 1, '3000.0000'],
    ['ENCAISSE', 1, '2000.0000'],
  ]);
});

it('does not exist when the portfolio is switched off', async () => {
  w.flagsOff.add('enable_check_portfolio');
  expect((await w.call(api.checks.list)).status).toBe(404);
  // A check can still be recorded as a plain bank receipt.
  const part = { mode: 'CHECK', reference: '9', accountId: bank, amount: '100' };
  const { payments } = await w.ok(api.payments.receive, {
    body: { partnerId: client, parts: [part] },
  });
  expect(payments[0]).not.toHaveProperty('instrumentId');
  expect(await w.balanceOf(bank)).toBe('1100.0000');
});

describe('switching the portfolio off', () => {
  it('is blocked until every check is cashed or returned', async () => {
    const look = () =>
      w.db.withPlatform(async (tx) => {
        const { tenantId } = w.current();
        await w.db.setTenant(tx, tenantId);
        return checkPortfolioPreflight.run(tx, tenantId);
      });
    const check = await takeCheck('40000');
    expect((await look()).blockers).toEqual([
      { code: 'preflight.enable_check_portfolio.checks_waiting', count: 1 },
    ]);
    await clear(await deposited(check));
    expect((await look()).blockers).toEqual([]);
  });
});
