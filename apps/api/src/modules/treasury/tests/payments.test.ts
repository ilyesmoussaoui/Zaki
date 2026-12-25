import { api } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, type World } from './harness.js';

let w: World;
let cash: string;
let bank: string;
let client: string;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w.close());
beforeEach(async () => {
  await w.reset();
  cash = (await w.account('CASHBOX', 'CAISSE')).id;
  bank = (await w.account('BANK', 'BNA', '500000')).id;
  client = await w.partner('CUSTOMER');
});

const inCash = (amount: string) => ({ mode: 'CASH', accountId: cash, amount });
const byTransfer = (amount: string, reference = 'VIR-1') => ({
  mode: 'BANK_TRANSFER',
  accountId: bank,
  reference,
  amount,
});
const receive = (parts: object[], more: object = {}) =>
  w.call(api.payments.receive, { body: { partnerId: client, parts, ...more } });
const taxes = () =>
  w.t.sql<{ kind: string; tax_amount: string; source: string }>(
    'SELECT kind, source, tax_amount FROM tax_entries WHERE tenant_id = $1 ORDER BY created_at, id',
    [w.current().tenantId],
  );

describe('a receipt', () => {
  it('splits methods across invoices, oldest due first, and adds stamp duty to cash only', async () => {
    await w.invoice('CUSTOMER', client, '20000', 'F2', '2027-05-01');
    await w.invoice('CUSTOMER', client, '12000', 'F1', '2027-03-20');
    const parts = [inCash('10000'), byTransfer('15000')];
    const quote = await w.ok(api.payments.quoteReceipt, { body: { partnerId: client, parts } });
    expect(quote).toMatchObject({
      amount: '25000.0000',
      stampDuty: '100.0000',
      total: '25100.0000',
      unallocated: '0.0000',
    });

    const { status, body } = await receive(parts, { expectedTotal: quote.total });
    expect(status).toBe(201);
    expect(body.payments.map((p) => [p.mode, p.number, p.total])).toEqual([
      ['CASH', expect.stringMatching(/2027-000001$/), '10100.0000'],
      ['BANK_TRANSFER', expect.stringMatching(/2027-000002$/), '15000.0000'],
    ]);
    expect(body.payments[1]?.allocations.map((a) => [a.reference, a.amount])).toEqual([
      ['F1', '2000.0000'],
      ['F2', '13000.0000'],
    ]);
    expect(await w.owed(client)).toEqual({ F2: '7000.0000' });
    expect([await w.balanceOf(cash), await w.balanceOf(bank)]).toEqual([
      '10100.0000',
      '515000.0000',
    ]);
    expect(await taxes()).toEqual([
      { kind: 'STAMP_DUTY', source: 'PAYMENT', tax_amount: '100.0000' },
    ]);
    // Opening balance of the bank, and two receipts.
    expect(await w.verifyBooks()).toBe(3);
  });

  it('keeps what is not owed as an advance, and matches it later', async () => {
    const { body } = await receive([byTransfer('5000')]);
    const [advance] = body.payments;
    expect(advance?.unallocated).toBe('5000.0000');
    const bill = await w.invoice('CUSTOMER', client, '8000', 'F1');
    const params = { id: advance?.id ?? '' };
    const allocate = [{ entryId: bill.entryId, amount: '3000' }];
    const matched = await w.ok(api.payments.allocate, { params, body: { allocate } });
    expect(matched.unallocated).toBe('2000.0000');
    const tooMuch = [{ entryId: bill.entryId, amount: '2500' }];
    const refused = await w.call(api.payments.allocate, { params, body: { allocate: tooMuch } });
    expect([refused.code, refused.problem.params?.left]).toEqual([
      'treasury.over_allocated',
      '2000.0000',
    ]);
    expect((await w.openItems(client)).unallocatedCredit).toBe('2000.0000');
    // Later matches are not part of the movement, so its hash still holds.
    await w.verifyBooks();
  });

  it('refuses a stale total, an over-paid invoice, a missing reference and a wrong account', async () => {
    const { entryId } = await w.invoice('CUSTOMER', client, '1000', 'F1');
    const code = async (parts: object[], more?: object) => {
      const { code, problem } = await receive(parts, more);
      return problem.fields?.[0]?.code ?? code;
    };
    expect(await code([inCash('1000')], { expectedTotal: '1000' })).toBe('treasury.total_changed');
    const allocate = [{ entryId, amount: '1500' }];
    expect(await code([byTransfer('1500')], { allocate })).toBe('treasury.over_allocated');
    expect(await code([{ mode: 'BANK_TRANSFER', accountId: bank, amount: '10' }])).toBe(
      'reference_required',
    );
    expect(await code([{ ...inCash('10'), accountId: bank }])).toBe('cashbox_required');
    expect(await code([{ ...byTransfer('10'), accountId: cash }])).toBe('bank_required');
    expect(await w.owed(client)).toEqual({ F1: '1000.0000' });
    // A refused receipt takes no number.
    const { body } = await receive([inCash('1000')]);
    expect(body.payments[0]?.number).toMatch(/000001$/);
  });

  it('finds the amount credited inside a fixed sum of cash', async () => {
    await w.invoice('CUSTOMER', client, '50000', 'F1');
    const { body } = await receive([{ mode: 'CASH', accountId: cash, tendered: '10100' }]);
    expect(body.payments[0]).toMatchObject({ amount: '10000.0000', stampDuty: '100.0000' });
    expect(await w.balanceOf(cash)).toBe('10100.0000');
  });

  it('is saved once when the request is sent twice', async () => {
    const key = randomUUID();
    const body = { partnerId: client, parts: [inCash('1000')] };
    const [a, b] = [
      await w.call(api.payments.receive, { body }, { key }),
      await w.call(api.payments.receive, { body }, { key }),
    ];
    expect(b.body).toEqual(a.body);
    expect(await w.balanceOf(cash)).toBe('1010.0000');
  });

  it('gives every receipt its own number and balance when several arrive together', async () => {
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => receive([byTransfer('100')])),
    );
    const numbers = answers.map((a) => a.body.payments[0]?.number.slice(-6)).sort();
    expect(numbers).toEqual(['000001', '000002', '000003', '000004', '000005', '000006']);
    expect(await w.balanceOf(bank)).toBe('500600.0000');
    await w.verifyBooks();
  });

  it('warns about several cash receipts on one day', async () => {
    await receive([inCash('1000')]);
    const body = { partnerId: client, parts: [inCash('2000')] };
    const { warnings } = await w.ok(api.payments.quoteReceipt, { body });
    expect(warnings).toEqual([
      { code: 'SEVERAL_CASH_RECEIPTS_TODAY', count: 2, amount: '3000.0000' },
    ]);
  });

  it('stays out of reach of another customer', async () => {
    const { body } = await receive([inCash('1000')]);
    const params = { id: body.payments[0]?.id ?? '' };
    const other = await w.company();
    expect((await w.call(api.payments.get, { params }, { as: other })).status).toBe(404);
    const list = await w.ok(api.payments.list, {}, { as: other });
    expect(list.items).toEqual([]);
  });
});

describe('a reversal', () => {
  it('writes the opposite movement, brings the debt back and takes the duty back', async () => {
    await w.invoice('CUSTOMER', client, '10000', 'F1', '2027-03-15');
    const { body } = await receive([inCash('10000')]);
    const params = { id: body.payments[0]?.id ?? '' };
    const reason = { reason: 'Erreur de saisie' };
    const undone = await w.ok(api.payments.reverse, { params, body: reason });
    expect([undone.reversed, undone.unallocated]).toEqual([true, '0.0000']);
    expect(await w.openItems(client)).toMatchObject({
      items: [{ reference: 'F1', left: '10000.0000', dueDate: '2027-03-15' }],
      unallocatedCredit: '0.0000',
    });
    expect(await w.balanceOf(cash)).toBe('0.0000');
    expect((await taxes()).map((e) => e.tax_amount)).toEqual(['100.0000', '-100.0000']);
    const again = await w.call(api.payments.reverse, { params, body: reason });
    expect(again.code).toBe('resource.invalid_state');
    await w.verifyBooks();
  });
});

describe('a refund', () => {
  it('pays out an advance, and gives back stamp duty in proportion', async () => {
    const { body } = await receive([inCash('10000')]);
    const receipt = body.payments[0]?.id ?? '';
    const refund = (amount: string) =>
      w.call(api.payments.refund, {
        body: {
          side: 'CUSTOMER',
          partnerId: client,
          accountId: cash,
          mode: 'CASH',
          amount,
          refundOfId: receipt,
          reason: 'Commande annulée',
        },
      });
    const paid = await refund('4000');
    expect(paid.body).toMatchObject({ stampCredit: '40.0000', total: '4040.0000' });
    expect(await w.balanceOf(cash)).toBe('6060.0000');
    expect((await refund('6001')).code).toBe('treasury.over_allocated');
    expect((await refund('6000')).body.stampCredit).toBe('60.0000');
    expect((await w.openItems(client)).unallocatedCredit).toBe('0.0000');
    await w.verifyBooks();
  });

  it('gives back the advance when the refund itself is reversed', async () => {
    await receive([byTransfer('5000')]);
    const { body } = await w.call(api.payments.refund, {
      body: {
        side: 'CUSTOMER',
        partnerId: client,
        accountId: bank,
        mode: 'BANK_TRANSFER',
        reference: 'VIR-9',
        amount: '5000',
        reason: 'Commande annulée',
      },
    });
    const reason = { reason: 'Mauvais client' };
    await w.ok(api.payments.reverse, { params: { id: body.id }, body: reason });
    expect(await w.openItems(client)).toMatchObject({ items: [], unallocatedCredit: '5000.0000' });
  });
});

describe('a supplier payment', () => {
  let supplier: string;
  beforeEach(async () => {
    supplier = await w.partner('SUPPLIER');
    await w.account('CASHBOX', 'COFFRE', '900000').then((a) => (cash = a.id));
  });
  const pay = (parts: object[], more: object = {}) =>
    w.call(api.payments.paySupplier, { body: { partnerId: supplier, parts, ...more } });

  it('needs a reason when cash pays an invoice above the legal limit, and bears no duty', async () => {
    await w.invoice('SUPPLIER', supplier, '1500000', 'FA-1');
    const refused = await pay([inCash('50000')]);
    expect(refused.code).toBe('treasury.cash_limit_reason_required');
    const { body, code } = await pay([inCash('50000')], { cashLimitReason: 'Seul mode accepté' });
    expect(code).toBeUndefined();
    expect(body.payments[0]).toMatchObject({
      stampDuty: '0.0000',
      cashLimitReason: 'Seul mode accepté',
    });
    expect(await w.owed(supplier, 'SUPPLIER')).toEqual({ 'FA-1': '1450000.0000' });
    await w.verifyBooks();
  });

  it('asks nothing when only the check part pays that invoice', async () => {
    await w.invoice('SUPPLIER', supplier, '1500000', 'FA-1', '2027-03-01');
    await w.invoice('SUPPLIER', supplier, '1000', 'FA-2', '2027-04-01');
    const { code } = await pay([byTransfer('1500000'), inCash('1000')]);
    // The bank allows an overdraft, and the transfer settled the large invoice alone.
    expect(code).toBeUndefined();
  });

  it('never takes more cash than there is', async () => {
    const { code, problem } = await pay([inCash('900001')], { allocate: 'NONE' });
    expect([code, problem.params?.available]).toEqual([
      'treasury.insufficient_funds',
      '900000.0000',
    ]);
  });

  it('follows a schedule, whichever way the invoice is paid', async () => {
    const bill = await w.invoice('SUPPLIER', supplier, '30000', 'FA-1');
    const instalment = (dueDate: string, amount = '10000') => ({ dueDate, amount });
    const create = (instalments: object[]) =>
      w.call(api.paymentSchedules.create, {
        body: { partnerId: supplier, purchaseDocumentId: bill.documentId, instalments },
      });
    const plan = ['2027-03-01', '2027-04-01', '2027-05-01'].map((d) => instalment(d));
    expect((await create([...plan, instalment('2027-06-01', '1')])).code).toBe(
      'treasury.over_allocated',
    );
    const { items } = (await create(plan)).body;
    const [first, second, third] = items;
    if (!first || !second || !third) throw new Error('three instalments expected');
    expect(first.overdueDays).toBe(9);

    // The second one first, by choice.
    const paid = await w.ok(api.paymentSchedules.pay, {
      params: { id: second.id },
      body: { version: second.version, ...{ mode: 'CASH', accountId: cash } },
    });
    expect(paid.schedule).toMatchObject({ status: 'PAID', paymentId: paid.payment.id });
    const left = await w.ok(api.paymentSchedules.list);
    expect([left.items.map((i) => i.id), left.total, left.overdue]).toEqual([
      [first.id, third.id],
      '20000.0000',
      '10000.0000',
    ]);
    // Then the oldest, without opening the schedule.
    const direct = await pay([inCash('10000')]);
    expect((await w.ok(api.paymentSchedules.list)).items.map((i) => i.id)).toEqual([third.id]);
    // Undoing that payment plans it again.
    const params = { id: direct.body.payments[0]?.id ?? '' };
    await w.ok(api.payments.reverse, { params, body: { reason: 'Erreur de saisie' } });
    expect((await w.ok(api.paymentSchedules.list)).items.map((i) => i.id)).toEqual([
      first.id,
      third.id,
    ]);
  });
});

describe('an expense', () => {
  let categoryId: string;
  beforeEach(async () => {
    const body = { code: 'CARB', nameFr: 'Carburant', glAccountCode: '6061' };
    categoryId = (await w.ok(api.expenseCategories.create, { body })).id;
  });
  const spend = (more: object) =>
    w.call(api.expenses.create, {
      body: { categoryId, label: 'Gasoil', amountHt: '1000', accountId: bank, ...more },
    });
  const tva = { code: 'TVA19', amount: '190', deductible: true, invoiceNumber: 'A-77' };
  const byCard = { mode: 'CARD', reference: 'AUT-5' };

  it('is recorded, paid and deducted at once, and undone with its payment', async () => {
    const partnerId = await w.validate(
      async (tx, v) =>
        (
          await w.partners.directory.create(tx, v, 'SUPPLIER', {
            legalName: 'Naftal',
            nif: '000016001234567',
            rc: '16/00-0012345B00',
          })
        ).id,
    );
    const { body, code, problem } = await spend({ ...byCard, partnerId, tva });
    expect([code, problem.fields]).toEqual([undefined, undefined]);
    expect(body).toMatchObject({ amountTtc: '1190.0000', tvaDeductible: true });
    expect(await w.balanceOf(bank)).toBe('498810.0000');
    expect((await taxes()).map((e) => [e.kind, e.tax_amount])).toEqual([
      ['TVA_DEDUCTIBLE', '190.0000'],
    ]);
    const params = { id: body.payment.id };
    await w.ok(api.payments.reverse, { params, body: { reason: 'Double saisie' } });
    expect((await taxes()).map((e) => e.tax_amount)).toEqual(['190.0000', '-190.0000']);
    expect(await w.balanceOf(bank)).toBe('500000.0000');
    await w.verifyBooks();
  });

  it('shows its receipt to a colleague, and takes only a file of the person who records it', async () => {
    const png = Buffer.from('89504e470d0a1a0a0102', 'hex');
    const colleague = {
      as: { ...w.current(), userId: randomUUID() },
      without: ['treasury.expense.create'] as const,
    };
    const file = await w.upload('recu.png', png);
    const params = { id: (await spend({ ...byCard, receiptFileId: file })).body.id };
    const answer = await w.call(api.expenses.receipt, { params }, colleague);
    expect([answer.status, answer.body]).toEqual([200, png]);
    expect((await w.call(api.files.read, { params: { id: file } }, colleague)).status).toBe(404);
    const reader = { without: ['treasury.expense.read'] as const };
    expect((await w.call(api.expenses.receipt, { params }, reader)).status).toBe(403);

    const bare = (await spend(byCard)).body;
    expect((await w.call(api.expenses.receipt, { params: { id: bare.id } })).status).toBe(404);
    await w.t.sql('UPDATE stored_files SET uploaded_by_id = NULL WHERE id = $1', [file]);
    expect((await spend({ ...byCard, receiptFileId: file })).problem.fields).toEqual([
      { path: 'receiptFileId', code: 'unknown' },
    ]);
  });

  it('refuses a deduction without a supplier, and an amount that does not fit the rate', async () => {
    const field = async (more: object) => (await spend(more)).problem.fields?.[0];
    expect(await field({ ...byCard, tva })).toEqual({
      path: 'partnerId',
      code: 'required_to_deduct',
    });
    const wrong = { ...tva, amount: '90', deductible: false };
    expect((await field({ ...byCard, tva: wrong }))?.code).toBe('does_not_match_rate');
  });
});
