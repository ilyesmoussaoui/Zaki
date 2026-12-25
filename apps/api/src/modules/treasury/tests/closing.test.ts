import { api } from '@zaki/contracts';
import { D, type Decimal } from '@zaki/fiscal-engine';
import { renderDocument, type PrintSnapshotInput } from '@zaki/print';
import { sampleSeller } from '@zaki/print/samples';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openCashDaysProbe, treasuryBalancesOn } from '../index.js';
import { createWorld, NO_SALES, type World } from './harness.js';

let w: World;
let cash: string;
let client: string;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w.close());
beforeEach(async () => {
  await w.reset();
  cash = (await w.account('CASHBOX', 'CAISSE', '5000')).id;
  client = await w.partner('CUSTOMER');
});

const receive = (amount: string) =>
  w.call(api.payments.receive, {
    body: { partnerId: client, parts: [{ mode: 'CASH', accountId: cash, amount }] },
  });
const preview = () => w.ok(api.dailyClosings.preview, { query: { accountId: cash } });
const close = (body: object, options?: Parameters<World['call']>[2]) =>
  w.call(api.dailyClosings.close, { body: { accountId: cash, ...body } }, options);

describe('balances for the accountant', () => {
  it('are those of the end of the day that is asked for', async () => {
    const bank = (await w.account('BANK', 'BNA')).id;
    await receive('10000');
    await w.ok(api.treasuryTransfers.create, {
      body: { fromAccountId: cash, toAccountId: bank, amount: '8000', reference: 'BV-1' },
    });
    const { tenantId, dossierId } = w.current();
    const on = async (day: string) =>
      Object.fromEntries(
        (
          await w.db.withTenant({ tenantId }, (tx) => treasuryBalancesOn(tx, { dossierId }, day))
        ).map((a) => [a.accountId, a.balance]),
      );
    expect(await on('2027-03-10')).toEqual({ [cash]: '7100.0000', [bank]: '8000.0000' });
    expect(await on('2027-03-09')).toEqual({ [cash]: '0.0000', [bank]: '0.0000' });
  });
});

describe('the daily closing', () => {
  it('states cash, stamp duty and sales, and enters the hash chain', async () => {
    const bank = (await w.account('BANK', 'BNA')).id;
    await receive('10000');
    await w.ok(api.treasuryTransfers.create, {
      body: { fromAccountId: cash, toAccountId: bank, amount: '8000', reference: 'BV-1' },
    });
    w.sales.totals = {
      ...NO_SALES,
      salesCount: 3,
      avoirCount: 1,
      salesHt: '10000.0000',
      salesTva: '1900.0000',
      salesTtc: '11900.0000',
      avoirHt: '1000.0000',
      avoirTva: '190.0000',
      avoirTtc: '1190.0000',
      byRate: [{ tvaCode: 'TVA19', rate: '19.0000', baseHt: '9000.0000', tva: '1710.0000' }],
      numbers: [{ documentType: 'FACTURE', first: 'FAC-2027-000001', last: 'FAC-2027-000003' }],
    };
    const seen = await preview();
    expect(seen).toMatchObject({
      canClose: true,
      zNumber: '1',
      businessDate: '2027-03-10',
      opening: '0.0000',
      totalIn: '15100.0000',
      totalOut: '8000.0000',
      expected: '7100.0000',
      stampDuty: { count: 1, amount: '100.0000' },
      sales: { invoices: 3, avoirs: 1, ht: '9000.0000', ttc: '10710.0000' },
      runningTotal: '10710.0000',
    });
    const { expected, businessDate } = seen;
    const { status, body } = await close({
      businessDate,
      expected,
      counts: { 2000: 3, 1000: 1, 100: 1 },
    });
    expect(status).toBe(201);
    expect(body).toMatchObject({
      counted: '7100.0000',
      difference: '0.0000',
      counts: { 2000: 3, 1000: 1, 100: 1 },
      sales: { tva: [{ code: 'TVA19', rate: '19.0000', base: '9000.0000', amount: '1710.0000' }] },
      series: [{ code: 'FACTURE', first: 'FAC-2027-000001', last: 'FAC-2027-000003' }],
      closedBy: 'Tenant Owner',
    });
    const { items } = await w.ok(api.treasuryMovements.list, { query: { accountId: cash } });
    expect(new Set(items.map((m) => m.closingId))).toEqual(new Set([body.id]));
    await w.verifyBooks();
  });

  it('gives later money to the next day, and never closes a day twice', async () => {
    const { expected, businessDate } = await preview();
    await close({ businessDate, expected, counts: { 1000: 5 } });
    const [next] = (await receive('1000')).body.payments;
    // The receipt keeps its real date, which decides the stamp duty. The cash is tomorrow's.
    expect(next?.date).toBe('2027-03-10');
    const { items } = await w.ok(api.treasuryMovements.list, { query: { accountId: cash } });
    expect(items[0]?.date).toBe('2027-03-11');
    const again = await preview();
    expect([again.canClose, again.businessDate]).toEqual([false, '2027-03-11']);
    const refused = await close({
      businessDate: '2027-03-11',
      expected: again.expected,
      counts: {},
    });
    expect(refused.code).toBe('treasury.day_not_open');

    w.at('2027-03-11T17:00:00Z');
    const tomorrow = await preview();
    expect(tomorrow).toMatchObject({
      canClose: true,
      zNumber: '2',
      opening: '5000.0000',
      expected: '6010.0000',
      coversFrom: '2027-03-11',
    });
  });

  it('accepts a difference with a reason and the right to do so', async () => {
    const { expected, businessDate } = await preview();
    const short = { businessDate, expected, counts: { 1000: 4, 500: 1 } };
    expect((await close(short)).code).toBe('treasury.difference_reason_required');
    const explained = { ...short, differenceReason: 'Erreur de rendu de monnaie' };
    const without = ['treasury.closing.difference'] as const;
    const refused = await close(explained, { without });
    expect([refused.status, refused.problem.approvable]).toEqual([
      403,
      'treasury.closing.difference',
    ]);

    const supervisor = await w.t.insert('users', {
      id: randomUUID(),
      tenant_id: w.current().tenantId,
      username: 'chef',
      full_name: 'Le Chef',
      password_hash: '!',
      status: 'ACTIVE',
    });
    const { id: approval } = await w.db.withTenant(w.current(), (tx) =>
      tx.supervisorApproval.create({
        data: {
          tenantId: w.current().tenantId,
          scopeDossierId: w.current().dossierId,
          requestedById: w.current().userId,
          approvedById: String(supervisor.id),
          permissionKey: 'treasury.closing.difference',
          subjectType: 'treasury_account',
          subjectId: cash,
          facts: { businessDate, expected, counted: '4500.0000' },
          expiresAt: new Date('2027-03-10T08:05:00Z'),
        },
      }),
    );
    const { body, code } = await close(explained, { without, approval });
    expect(code).toBeUndefined();
    expect([body.difference, body.totalOut]).toEqual(['-500.0000', '0.0000']);
    // The drawer now holds what was counted.
    expect(await w.balanceOf(cash)).toBe('4500.0000');
    w.at('2027-03-11T17:00:00Z');
    expect(await preview()).toMatchObject({ opening: '4500.0000', expected: '4500.0000' });
    await w.verifyBooks();
  });

  it('takes missing centimes as rounding, without a reason or a supervisor', async () => {
    await receive('200.42');
    const seen = await preview();
    const { expected, businessDate, rounding } = seen;
    const whole = D(expected).floor();
    expect(D(rounding.missing).toFixed(4)).toBe(D(expected).minus(whole).toFixed(4));
    const without = ['treasury.closing.difference'] as const;
    const count = (total: Decimal) => ({
      businessDate,
      expected,
      counts: { 1: Number(total.toFixed(0)) },
    });
    // One dinar less is no longer rounding.
    const short = await close(count(whole.minus('1')), { without });
    expect(short.code).toBe('treasury.difference_reason_required');

    const { body, code } = await close(count(whole), { without });
    expect(code).toBeUndefined();
    const difference = `-${rounding.missing}`;
    expect(body).toMatchObject({ difference, differenceReason: null, isRounding: true });
    expect((await w.ok(api.dailyClosings.list)).items[0]).toMatchObject({ isRounding: true });
    // It is still a movement of its own, and the drawer holds what was counted.
    expect(await w.balanceOf(cash)).toBe(whole.toFixed(4));
    const { items } = await w.ok(api.treasuryMovements.list, { query: { accountId: cash } });
    expect(items[0]).toMatchObject({ kind: 'CASH_DIFFERENCE', closingId: body.id });
    const [event] = await w.t.sql<{ rounding: boolean }>(
      `SELECT (payload->>'isRounding')::boolean AS rounding FROM outbox_events
        WHERE aggregate_id = $1`,
      [body.id],
    );
    expect(event?.rounding).toBe(true);
    await w.verifyBooks();
  });

  it('starts the count over when money moved after the preview', async () => {
    const { expected, businessDate } = await preview();
    await receive('1000');
    const refused = await close({ businessDate, expected, counts: { 1000: 5 } });
    expect([refused.code, refused.problem.params?.expected]).toEqual([
      'treasury.expected_changed',
      '6010.0000',
    ]);
  });

  it('blocks a cashbox left open since yesterday, but only after the time allowed', async () => {
    w.at('2027-03-11T10:30:00Z'); // 11:30 in Algiers. The limit is noon.
    expect((await receive('1000')).status).toBe(201);
    w.at('2027-03-11T11:30:00Z');
    const blocked = await receive('1000');
    expect([blocked.code, blocked.problem.params?.businessDate]).toEqual([
      'treasury.closing_overdue',
      '2027-03-10',
    ]);
    // Yesterday closes first and without today's receipt.
    const late = await preview();
    expect(late).toMatchObject({ businessDate: '2027-03-10', expected: '5000.0000' });
    await close({ businessDate: '2027-03-10', expected: '5000', counts: { 1000: 5 } });
    expect((await receive('1000')).status).toBe(201);
    expect(await preview()).toMatchObject({ businessDate: '2027-03-11', expected: '7020.0000' });
    await w.verifyBooks();
  });

  it('counts each sale once from one closing to the next', async () => {
    const first = await preview();
    await close({ businessDate: first.businessDate, expected: '5000', counts: { 1000: 5 } });
    w.at('2027-03-11T17:00:00Z');
    w.sales.ranges.length = 0;
    await preview();
    const [range] = w.sales.ranges;
    expect(String(range?.[0])).toBe(first.lastSequenceNo);
  });
});

describe('accounts', () => {
  it('cannot be archived with money in them, and a cashbox has no overdraft', async () => {
    const account = await w.ok(api.treasuryAccounts.get, { params: { id: cash } });
    const params = { id: cash };
    const archive = await w.call(api.treasuryAccounts.archive, {
      params,
      body: { version: account.version },
    });
    expect(archive.code).toBe('resource.invalid_state');
    const overdraft = await w.call(api.treasuryAccounts.update, {
      params,
      body: { version: account.version, allowNegative: true },
    });
    expect(overdraft.problem.fields?.[0]?.code).toBe('bank_only');
    const twice = await w.call(api.treasuryAccounts.create, {
      body: { code: 'CAISSE', name: 'Encore', kind: 'CASHBOX' },
    });
    expect(twice.code).toBe('resource.already_exists');
    const renamed = await w.ok(api.treasuryAccounts.update, {
      params,
      body: { version: account.version, name: 'Caisse principale' },
    });
    expect([renamed.name, renamed.version]).toEqual(['Caisse principale', account.version + 1]);
  });
});

describe('printing', () => {
  type Unsigned<T> = T extends unknown ? Omit<T, 'company'> : never;
  /** The printing package checks every sum before it draws anything. */
  const draw = (paper: Unsigned<PrintSnapshotInput> | null | undefined) => {
    if (!paper) throw new Error('Nothing to print');
    const input = { ...paper, company: sampleSeller } as PrintSnapshotInput;
    return renderDocument(input, { locale: 'fr', fontCss: '' }).title;
  };

  it('gives receipts and closings whose sums agree', async () => {
    await w.invoice('CUSTOMER', client, '10000', 'F1');
    const [receipt] = (await receive('4000')).body.payments;
    const { expected, businessDate } = await preview();
    const { body } = await close({ businessDate, expected, counts: { 1000: 9, 20: 2 } });
    const { prints } = w.treasury;
    const [paper, z] = await w.validate(async (tx, v) => [
      await prints.payment(tx, v, receipt?.id ?? ''),
      await prints.dailyClosing(tx, v, body.id),
    ]);
    expect(paper).toMatchObject({
      direction: 'RECEIVED',
      amount: '4000.0000',
      total: '4040.0000',
      allocations: [{ number: 'F1', issueDate: '2027-03-01', amount: '4000.0000' }],
      unallocated: '0.0000',
      cashier: 'Tenant Owner',
    });
    expect(z?.cash).toMatchObject({
      opening: '0.0000',
      receipts: '4000.0000',
      stampDuty: '40.0000',
      other: '5000.0000',
      expected: '9040.0000',
    });
    expect(z?.denominations).toEqual([
      { value: '1000', count: 9 },
      { value: '20', count: 2 },
    ]);
    expect(draw(paper)).toContain(receipt?.number);
    expect(draw(z)).toContain('1');
    const none = await w.validate((tx, v) => prints.dailyClosing(tx, v, client));
    expect(none).toBeNull();
  });

  it('gives a voucher for an expense, even without a beneficiary', async () => {
    const category = await w.ok(api.expenseCategories.create, {
      body: { code: 'CARB', nameFr: 'Carburant' },
    });
    const { body, code } = await w.call(api.expenses.create, {
      body: {
        categoryId: category.id,
        label: 'Gasoil',
        amountHt: '1000',
        accountId: cash,
        mode: 'CASH',
      },
    });
    expect(code).toBeUndefined();
    const voucher = await w.validate((tx, v) => w.treasury.prints.payment(tx, v, body.payment.id));
    expect(voucher).toMatchObject({
      direction: 'PAID',
      partner: null,
      label: 'Gasoil',
      total: '1000.0000',
      stampDuty: '0.0000',
    });
    expect(draw(voucher)).toContain(body.payment.number);
  });
});

describe('before a return is filed', () => {
  it('counts the cash days of the period without a closing', async () => {
    const look = (from: string, to: string) =>
      w.validate((tx, { tenantId, dossierId, now }) =>
        openCashDaysProbe(tx, { tenantId, dossierId, from, to, now }),
      );
    const march = () => look('2027-03-01', '2027-03-31');
    const open = (count: number) => [
      { code: 'CASHBOX_NOT_CLOSED', severity: 'WARNING', count, params: {} },
    ];
    await receive('1000');
    await receive('2000');
    await w.account('BANK', 'BNA', '1000');
    expect(await march()).toEqual(open(1));
    expect(await look('2027-02-01', '2027-02-28')).toEqual([]);

    const { expected, businessDate } = await preview();
    const { code } = await close({
      businessDate,
      expected,
      counts: { 1000: 8, 20: 1, 10: 1 },
    });
    expect(code).toBeUndefined();
    expect(await march()).toEqual([]);
    // Cash taken after the closing belongs to the next day, still open.
    await receive('500');
    expect(await look('2027-03-01', '2027-03-10')).toEqual([]);
    expect(await march()).toEqual(open(1));
  });
});
