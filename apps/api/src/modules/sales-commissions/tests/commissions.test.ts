import { api } from '@zaki/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, ok, type World } from '../../../testing/sales-world.js';
import { createCommissions, commissionsPreflight, type CommissionModule } from '../index.js';

let w: World;
let source: CommissionModule['source'];
beforeAll(async () => {
  w = await createWorld(({ db, audit, partners, treasury }) => {
    const { collections } = treasury;
    const commissions = createCommissions({ db, auditIsca: audit, partners, collections });
    source = commissions.source;
    return [commissions.module];
  });
});
afterAll(() => w.close());
beforeEach(() => on('2026-06-15'));

const on = (date: string) => void (w.clock.now = new Date(`${date}T09:00:00.000Z`));
const lines = (productId: string, quantity: string) => [{ productId, quantity }];

/** A company with a rep on a plan of 1 %, then 2 % from 100 000 DA excluding TVA. */
async function company(more: { plan?: object; rep?: object; flags?: object } = {}) {
  const c = await w.company({ flags: { enable_check_portfolio: true, ...more.flags } });
  const account = async (code: string, kind: string) =>
    ok(await c.call(api.treasuryAccounts.create, { body: { code, name: code, kind } })).id;
  const cashboxId = await account('CAISSE', 'CASHBOX');
  const bankId = await account('BANQUE', 'BANK');
  const rep = ok(
    await c.call(api.salesReps.create, {
      body: { code: 'R1', fullName: 'Amine Belkacem', userId: null, ...more.rep },
    }),
  );
  const plan = ok(
    await c.call(api.commissionPlans.create, {
      body: {
        code: 'STD',
        name: 'Commerciaux',
        basis: 'COLLECTED_HT',
        tierMode: 'WHOLE',
        ladders: [
          {
            familyId: null,
            tiers: [
              { from: '0', rate: '1' },
              { from: '100000', rate: '2' },
            ],
          },
        ],
        ...more.plan,
      },
    }),
  );
  const assign = (salesRepId: string, planId = plan.id, body: object = {}) =>
    c.call(api.commissionPlans.assign, {
      params: { id: planId },
      body: { salesRepId, validFrom: '2026-01-01', ...body },
    });
  ok(await assign(rep.id));
  const product = await c.product({ price: '1000.0000', cost: '600.0000' });
  const client = await c.client({ salesRepId: rep.id });

  /** An invoice, with or without its money. 100 pieces are 100 000 HT and 119 000 TTC. */
  const sell = async (quantity: string, parts?: object[], header: object = {}, by = product.id) =>
    ok(
      await c.validate(await c.draft('FACTURE', client.id, lines(by, quantity), { ...header }), {
        body: parts ? { payment: { parts } } : {},
      }),
    );
  const cash = (amount: string) => ({ mode: 'CASH', accountId: cashboxId, amount });
  const transfer = (amount: string) => ({
    mode: 'BANK_TRANSFER',
    accountId: bankId,
    amount,
    reference: 'VIR',
  });
  const check = (amount: string, reference = '0012345') => ({
    mode: 'CHECK',
    amount,
    reference,
    instrument: { bankName: 'BNA', issuedOn: '2026-06-15', dueDate: '2026-06-20' },
  });
  const month = async (m: string) => {
    const page = ok(await c.call(api.commissions.month, { params: { month: m } }));
    return { ...page, row: page.items.find((i) => i.rep.id === rep.id && i.plan.id === plan.id) };
  };
  const detail = async (m: string) =>
    ok(
      await c.call(api.commissions.detail, {
        params: { month: m, salesRepId: rep.id, planId: plan.id },
      }),
    );
  const validate = (m: string, expected: string, extra: object = {}) =>
    c.call(api.commissions.validate, {
      params: { month: m },
      body: { items: [{ salesRepId: rep.id, planId: plan.id, expected, ...extra }] },
    });
  const checkOf = async (reference: string) => {
    const { items } = ok(await c.call(api.checks.list));
    const found = items.find((i) => i.number === reference);
    if (!found) throw new Error(`No check ${reference}`);
    return found;
  };
  const step = async (reference: string, name: 'deposit' | 'clear' | 'bounce') => {
    const { id, version } = await checkOf(reference);
    if (name === 'deposit') {
      const body = { accountId: bankId, slipNo: 'B1', checks: [{ id, version }] };
      return void ok(await c.call(api.checks.deposit, { body }));
    }
    const body = name === 'clear' ? { version } : { version, reason: 'Sans provision' };
    ok(await c.call(api.checks[name], { params: { id }, body }));
  };
  return {
    ...c,
    rep,
    plan,
    goods: product,
    customer: client,
    cashboxId,
    bankId,
    assign,
    sell,
    cash,
    transfer,
    check,
    month,
    detail,
    validateMonth: validate,
    step,
  };
}
type Shop = Awaited<ReturnType<typeof company>>;
const avoir = async (c: Shop, invoiceId: string, body: object) =>
  ok(
    await c.validate(
      ok(await c.call(api.salesDocuments.creditNote, { params: { id: invoiceId }, body })),
    ),
  ).document;

describe('commission on collected money', () => {
  it('counts what was paid, never what was invoiced', async () => {
    const c = await company();
    await c.sell('100');
    expect((await c.month('2026-06')).row).toMatchObject({ collected: '0.0000', total: '0.0000' });
    await c.sell('50', [c.transfer('59500')]);
    const { row, canValidate, totals } = await c.month('2026-06');
    expect(row).toMatchObject({
      state: 'OPEN',
      collected: '59500.0000',
      base: '50000.0000',
      total: '500.0000',
      payable: '500.0000',
    });
    expect(canValidate).toBe(false);
    expect(totals.total).toBe('500.0000');
    // A payment on account pays the oldest invoice, and opens the second tier.
    ok(
      await c.call(api.payments.receive, {
        body: {
          partnerId: c.customer.id,
          parts: [c.transfer('59500')],
          expectedTotal: '59500.0000',
        },
      }),
    );
    expect(await c.detail('2026-06')).toMatchObject({
      base: '100000.0000',
      total: '2000.0000',
      ladders: [
        { family: null, slices: [{ from: '100000.0000', rate: '2.0000', amount: '2000.0000' }] },
      ],
      lines: [{ kind: 'COLLECTED' }, { kind: 'COLLECTED' }],
    });
  });

  it('leaves the stamp duty of a cash payment out', async () => {
    const c = await company({ plan: { basis: 'COLLECTED_AMOUNT' } });
    await c.sell('10', [c.cash('11900')]);
    expect((await c.month('2026-06')).row).toMatchObject({
      collected: '11900.0000',
      base: '11900.0000',
      total: '119.0000',
    });
  });

  it('waits for the bank to pay a check', async () => {
    const c = await company();
    await c.sell('50', [c.check('59500')]);
    expect((await c.month('2026-06')).row).toMatchObject({
      total: '0.0000',
      waiting: '59500.0000',
    });
    expect((await c.detail('2026-06')).pending).toMatchObject([
      { reason: 'CHECK_NOT_CASHED', amount: '59500.0000' },
    ]);
    await c.step('0012345', 'deposit');
    on('2026-07-03');
    await c.step('0012345', 'clear');
    expect((await c.month('2026-06')).row).toMatchObject({ total: '0.0000' });
    expect((await c.month('2026-07')).row).toMatchObject({ total: '500.0000', waiting: '0.0000' });
  });

  it('gives nothing for a check that comes back', async () => {
    const c = await company();
    await c.sell('50', [c.check('59500')]);
    await c.step('0012345', 'deposit');
    await c.step('0012345', 'bounce');
    expect((await c.month('2026-06')).row).toMatchObject({ total: '0.0000', waiting: '0.0000' });
  });

  it('takes back a payment undone after its month was validated, tier included', async () => {
    const c = await company();
    await c.sell('60', [c.transfer('71400')]);
    const { receipts } = await c.sell('50', [c.transfer('59500')]);
    on('2026-07-02');
    const [validated] = ok(await c.validateMonth('2026-06', '2200.0000')).items;
    expect(validated).toMatchObject({ state: 'TO_PAY', total: '2200.0000' });
    ok(
      await c.call(api.payments.reverse, {
        params: { id: receipts[0]?.paymentId ?? '' },
        body: { reason: 'Virement rejeté par la banque' },
      }),
    );
    const july = await c.detail('2026-07');
    // June falls from 110 000 at 2 % to 60 000 at 1 %.
    expect(july).toMatchObject({
      commission: '0.0000',
      adjustment: '-1600.0000',
      total: '-1600.0000',
      payable: '0.0000',
      adjustments: [{ month: '2026-06', before: '2200.0000', after: '600.0000' }],
      lines: [{ kind: 'REVERSED', month: '2026-06', collected: '-59500.0000' }],
    });
    expect((await c.detail('2026-06')).total).toBe('2200.0000');

    // What is left to take back follows the rep until it is covered.
    on('2026-08-04');
    expect(ok(await c.validateMonth('2026-07', '-1600.0000')).items[0]?.state).toBe('NOTHING_DUE');
    await c.sell('50', [c.transfer('59500')]);
    expect((await c.month('2026-08')).row).toMatchObject({
      commission: '500.0000',
      carriedIn: '-1600.0000',
      total: '-1100.0000',
    });
  });

  it('follows the money of an avoir', async () => {
    const c = await company();
    const { document } = await c.sell('10', [c.transfer('11900')]);
    const lineId = document.lines[0]?.id;
    const returned = { reason: 'RETURN', returnsGoods: true };
    // The invoice was paid, so the client now has 4 760 to use. Nothing has left yet.
    const credit = await avoir(c, document.id, {
      ...returned,
      lines: [{ lineId, quantity: '4' }],
    });
    expect((await c.month('2026-06')).row?.base).toBe('10000.0000');
    ok(
      await c.call(api.payments.refund, {
        body: {
          side: 'CUSTOMER',
          partnerId: c.customer.id,
          accountId: c.bankId,
          mode: 'BANK_TRANSFER',
          amount: '4760',
          reference: 'VIR-2',
          reason: 'Retour de marchandise',
        },
      }),
    );
    const june = await c.detail('2026-06');
    expect(june).toMatchObject({ collected: '7140.0000', base: '6000.0000', total: '60.0000' });
    expect(june.lines).toContainEqual(
      expect.objectContaining({
        kind: 'GIVEN_BACK',
        document: { id: credit.id, number: credit.number, type: 'AVOIR' },
      }),
    );
  });

  it('is not touched by an avoir on an invoice that nobody paid', async () => {
    const c = await company();
    const { document } = await c.sell('10');
    await avoir(c, document.id, { reason: 'CANCELLATION', returnsGoods: true });
    expect(await c.detail('2026-06')).toMatchObject({ total: '0.0000', lines: [] });
  });

  it('uses the scale of the nearest family, and the margin when the plan says so', async () => {
    const c = await company();
    const family = async (code: string, parentId?: string) =>
      ok(
        await c.call(api.productFamilies.create, {
          body: { code, nameFr: code, ...(parentId ? { parentId } : {}) },
        }),
      ).id;
    const drinks = await family('BOISSONS');
    const water = await family('EAUX', drinks);
    const juice = await c.product({ price: '1000.0000', cost: '600.0000', familyId: water });
    const body = {
      version: c.plan.version,
      basis: 'COLLECTED_MARGIN',
      ladders: [
        { familyId: null, tiers: [{ from: '0', rate: '10' }] },
        { familyId: drinks, tiers: [{ from: '0', rate: '5' }] },
      ],
    };
    ok(await c.call(api.commissionPlans.update, { params: { id: c.plan.id }, body }));
    const items = [...lines(c.goods.id, '10'), ...lines(juice.id, '30')];
    const draft = await c.draft('FACTURE', c.customer.id, items);
    ok(await c.validate(draft, { body: { payment: { parts: [c.transfer('47600')] } } }));
    const june = await c.detail('2026-06');
    expect(june.ladders).toMatchObject([
      { family: null, base: '4000.0000', amount: '400.0000' },
      { family: { id: drinks, nameFr: 'BOISSONS' }, base: '12000.0000', amount: '600.0000' },
    ]);
    expect(june.lines).toHaveLength(1);
  });

  it('counts for each plan and each rep apart', async () => {
    const c = await company();
    const body = {
      code: 'PRIME',
      name: 'Prime',
      basis: 'COLLECTED_AMOUNT',
      tierMode: 'PROGRESSIVE',
      ladders: [{ familyId: null, tiers: [{ from: '0', rate: '0.5' }] }],
    };
    const bonus = ok(await c.call(api.commissionPlans.create, { body }));
    ok(await c.assign(c.rep.id, bonus.id));
    await c.sell('10', [c.transfer('11900')]);
    on('2026-07-02');
    ok(await c.validateMonth('2026-06', '100.0000'));
    const other = (await c.month('2026-06')).items.find((i) => i.plan.id === bonus.id);
    expect(other).toMatchObject({ state: 'OPEN', total: '59.5000' });
  });
});

describe('validating a month', () => {
  it('needs the month to be over, the total on the screen, and the months in order', async () => {
    const c = await company();
    await c.sell('10', [c.transfer('11900')]);
    expect((await c.validateMonth('2026-06', '100.0000')).problem).toMatchObject({
      code: 'commissions.month_not_over',
    });
    on('2026-07-10');
    await c.sell('20', [c.transfer('23800')]);
    on('2026-08-01');
    expect((await c.month('2026-07')).row?.blockedBy).toBe('2026-06');
    expect((await c.validateMonth('2026-07', '200.0000')).problem).toMatchObject({
      code: 'commissions.earlier_month_open',
      params: { month: '2026-06' },
    });
    expect((await c.validateMonth('2026-06', '90.0000')).problem).toMatchObject({
      code: 'commissions.total_changed',
      params: { total: '100.0000' },
    });
    const correction = { amount: '50.0000', reason: 'Prime de lancement' };
    const [june] = ok(await c.validateMonth('2026-06', '100.0000', { correction })).items;
    expect(june).toMatchObject({ correction: '50.0000', total: '150.0000' });
    expect((await c.validateMonth('2026-06', '100.0000')).problem.code).toBe(
      'resource.already_exists',
    );
    const detail = await c.detail('2026-06');
    expect(detail).toMatchObject({ correctionReason: correction.reason, state: 'TO_PAY' });
    expect(detail.validatedAt).toBe('2026-08-01T09:00:00.000Z');
    ok(await c.validateMonth('2026-07', '200.0000'));
  });

  it('writes nothing when one line of several is refused', async () => {
    const c = await company();
    await c.sell('10', [c.transfer('11900')]);
    on('2026-07-02');
    const good = { salesRepId: c.rep.id, planId: c.plan.id, expected: '100.0000' };
    const answer = await c.call(api.commissions.validate, {
      params: { month: '2026-06' },
      body: { items: [good, { ...good, salesRepId: c.plan.id }] },
    });
    expect(answer.status).toBe(404);
    expect((await c.month('2026-06')).row?.state).toBe('OPEN');
  });

  it('keeps the terms of a validated month when the plan changes', async () => {
    const c = await company();
    await c.sell('10', [c.transfer('11900')]);
    on('2026-07-02');
    ok(await c.validateMonth('2026-06', '100.0000'));
    const ladders = [{ familyId: null, tiers: [{ from: '0', rate: '7' }] }];
    const body = { version: c.plan.version, ladders };
    const params = { id: c.plan.id };
    ok(await c.call(api.commissionPlans.update, { params, body }));
    expect((await c.call(api.commissionPlans.update, { params, body })).problem.code).toBe(
      'resource.version_conflict',
    );
    expect((await c.detail('2026-06')).ladders[0]?.slices[0]?.rate).toBe('1.0000');
    await c.sell('10', [c.transfer('11900')]);
    expect((await c.month('2026-07')).row?.total).toBe('700.0000');
  });
});

describe('paying', () => {
  async function owed(more: Parameters<typeof company>[0] = {}) {
    const c = await company(more);
    await c.sell('100', [c.transfer('119000')]);
    on('2026-07-02');
    const [row] = ok(await c.validateMonth('2026-06', '2000.0000')).items;
    const category = ok(
      await c.call(api.expenseCategories.create, { body: { code: 'COM', nameFr: 'Commissions' } }),
    );
    const pay = () =>
      c.call(api.commissions.pay, {
        params: { id: row?.statementId ?? '' },
        body: {
          accountId: c.bankId,
          categoryId: category.id,
          mode: 'BANK_TRANSFER',
          reference: 'VIR-9',
        },
      });
    return { c, pay, statementId: row?.statementId ?? '' };
  }

  it('is an expense of treasury, and is owed again when that payment is undone', async () => {
    const { c, pay } = await owed();
    expect(ok(await pay()).state).toBe('PAID');
    expect((await c.detail('2026-06')).paidBy).toBe('TREASURY');
    expect((await pay()).problem.code).toBe('resource.invalid_state');
    const [expense] = ok(await c.call(api.expenses.list)).items;
    expect(expense).toMatchObject({ amountTtc: '2000.0000', category: { code: 'COM' } });
    ok(
      await c.call(api.payments.reverse, {
        params: { id: expense?.payment.id ?? '' },
        body: { reason: 'Mauvais compte' },
      }),
    );
    expect((await c.month('2026-06')).row?.state).toBe('TO_PAY');
    expect(ok(await pay()).state).toBe('PAID');
  });

  it('goes through payroll for an employee', async () => {
    const { c, pay, statementId } = await owed();
    const due = (month: string) => c.read((tx) => source.due(tx, c.context(), { month }));
    expect(await due('2026-07')).toEqual([]);
    const employeeId = await employee(c);
    const { version } = ok(await c.call(api.salesReps.get, { params: { id: c.rep.id } }));
    ok(
      await c.call(api.salesReps.update, {
        params: { id: c.rep.id },
        body: { version, employeeId },
      }),
    );
    expect((await pay()).problem.code).toBe('commissions.paid_by_payroll');
    expect(await due('2026-05')).toEqual([]);
    expect(await due('2026-07')).toEqual([
      { statementId, employeeId, month: '2026-06', amount: '2000.0000' },
    ]);
    const runId = await payrollRun(c);
    const mark = () =>
      c.validating((tx, v) => source.markPaid(tx, v, { runId, statementIds: [statementId] }));
    await mark();
    await expect(mark()).rejects.toMatchObject({ code: 'resource.invalid_state' });
    expect(await due('2026-07')).toEqual([]);
    expect(await c.detail('2026-06')).toMatchObject({ state: 'PAID', paidBy: 'PAYROLL' });
  });

  it('is asked about before the module goes', async () => {
    const { c, pay } = await owed();
    const ask = () =>
      w.db.withPlatform(async (tx) => {
        await w.db.setTenant(tx, c.tenantId);
        return commissionsPreflight.run(tx, c.tenantId);
      });
    expect((await ask()).warnings).toEqual([
      { code: 'preflight.sales_commissions.unpaid', count: 1 },
    ]);
    ok(await pay());
    expect(await ask()).toEqual({ blockers: [], warnings: [] });
  });
});

describe('who may do what', () => {
  it('shows people their own months, and hides the margin from them', async () => {
    const c = await company({ plan: { basis: 'COLLECTED_MARGIN' } });
    const seller = await c.person(['commissions.own.read']);
    const { version } = ok(await c.call(api.salesReps.get, { params: { id: c.rep.id } }));
    ok(
      await c.call(api.salesReps.update, {
        params: { id: c.rep.id },
        body: { version, userId: seller.userId },
      }),
    );
    await c.sell('10', [c.transfer('11900')]);
    const params = { month: '2026-06' };
    const { items } = ok(await seller.call(api.commissions.mine, { params }));
    expect(items).toMatchObject([
      { total: '40.0000', base: null, ladders: [], lines: [{ base: null }] },
    ]);
    expect((await seller.call(api.commissions.month, { params })).status).toBe(403);
    expect(ok(await c.call(api.commissions.mine, { params })).items).toEqual([]);
  });

  it('refuses each write without its permission', async () => {
    const c = await company();
    const reader = await c.person(['commissions.statement.read', 'commissions.plan.read']);
    const id = c.plan.id;
    const params = { id };
    const calls = [
      reader.call(api.commissionPlans.create, { body: {} }),
      reader.call(api.commissionPlans.update, { params, body: {} }),
      reader.call(api.commissionPlans.assign, { params, body: {} }),
      reader.call(api.commissions.validate, { params: { month: '2026-06' }, body: {} }),
      reader.call(api.commissions.pay, { params, body: {} }),
      reader.call(api.salesReps.create, { body: {} }),
    ];
    for (const answer of await Promise.all(calls)) expect(answer.status).toBe(403);
    expect(ok(await reader.call(api.commissionPlans.list)).items).toHaveLength(1);
  });

  it('disappears when switched off, and misses nothing when it comes back', async () => {
    const c = await company();
    await c.sell('10', [c.transfer('11900')]);
    w.setRights(c.tenantId, { modules: { sales_commissions: false } });
    const params: Record<string, string> = {
      month: '2026-06',
      id: c.plan.id,
      assignmentId: c.plan.id,
      salesRepId: c.rep.id,
      planId: c.plan.id,
    };
    for (const e of [...Object.values(api.commissions), ...Object.values(api.commissionPlans)]) {
      expect((await c.call(e, { params, body: {} })).status, e.id).toBe(404);
    }
    expect(await c.read((tx) => source.due(tx, c.context(), { month: '2026-06' }))).toEqual([]);
    // Reps stay: invoices name them, with or without commissions.
    expect((await c.call(api.salesReps.list)).status).toBe(200);
    await c.sell('10', [c.transfer('11900')]);
    w.setRights(c.tenantId, {});
    expect((await c.month('2026-06')).row).toMatchObject({ base: '20000.0000' });
  });
});

describe('plans', () => {
  it('refuse a scale with a hole, a rep twice, and a stranger', async () => {
    const c = await company();
    const ladders = [{ familyId: c.rep.id, tiers: [{ from: '0', rate: '1' }] }];
    const body = { version: c.plan.version, ladders };
    const params = { id: c.plan.id };
    const unknown = await c.call(api.commissionPlans.update, { params, body });
    expect(unknown.problem.fields).toEqual([{ path: 'ladders.0.familyId', code: 'unknown' }]);
    expect((await c.assign(c.rep.id)).problem.fields?.[0]?.code).toBe('already_on_plan');
    expect((await c.assign(c.plan.id)).problem.fields?.[0]?.path).toBe('salesRepId');
    const other = await company();
    expect((await other.assign(c.rep.id)).problem.fields?.[0]?.path).toBe('salesRepId');
    expect((await other.call(api.commissionPlans.update, { params, body })).status).toBe(404);
  });

  it('let a rep leave, and everybody when the plan is archived', async () => {
    const c = await company();
    const [assignment] = ok(await c.call(api.commissionPlans.list)).items[0]?.assignments ?? [];
    const left = ok(
      await c.call(api.commissionPlans.updateAssignment, {
        params: { id: c.plan.id, assignmentId: assignment?.id ?? '' },
        body: { validTo: '2026-06-10', monthlyTarget: '300000' },
      }),
    );
    expect(left.assignments).toMatchObject([
      { validTo: '2026-06-10', monthlyTarget: '300000.0000' },
    ]);
    await c.sell('10', [c.transfer('11900')]);
    expect((await c.month('2026-06')).row).toMatchObject({
      total: '0.0000',
      target: '300000.0000',
    });
    ok(await c.assign(c.rep.id, c.plan.id, { validFrom: '2026-06-11' }));
    expect((await c.month('2026-06')).row?.total).toBe('100.0000');
    const archived = ok(
      await c.call(api.commissionPlans.update, {
        params: { id: c.plan.id },
        body: { version: c.plan.version, archived: true },
      }),
    );
    expect(archived.assignments.map((a) => a.validTo).sort()).toEqual(['2026-06-10', '2026-06-15']);
    expect(ok(await c.call(api.commissionPlans.list)).items).toEqual([]);
    expect((await c.assign(c.rep.id)).problem.code).toBe('resource.invalid_state');
    expect((await c.month('2026-06')).row?.total).toBe('100.0000');
  });
});

async function employee(c: Shop): Promise<string> {
  const { id } = await c.read((tx) =>
    tx.employee.create({
      data: {
        tenantId: c.tenantId,
        dossierId: c.dossierId,
        code: 'E1',
        lastName: 'Belkacem',
        firstName: 'Amine',
        hiredOn: new Date('2026-01-01T00:00:00.000Z'),
      },
    }),
  );
  return id;
}
async function payrollRun(c: Shop): Promise<string> {
  const { id } = await c.read(async (tx) => {
    const ruleset = await tx.legalRuleset.findFirstOrThrow({ select: { id: true } });
    return tx.payrollRun.create({
      data: {
        tenantId: c.tenantId,
        dossierId: c.dossierId,
        periodYear: 2026,
        periodMonth: 7,
        rulesetId: ruleset.id,
      },
    });
  });
  return id;
}
