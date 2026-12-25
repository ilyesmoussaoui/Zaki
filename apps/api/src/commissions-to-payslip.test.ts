import { api } from '@zaki/contracts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createFiles, diskStore } from './platform/storage/index.js';
import { createWorld, ok, type World } from './testing/sales-world.js';
import { fiscalDz } from './modules/fiscal-dz/index.js';
import { createCommissions } from './modules/sales-commissions/index.js';
import { createPayrollHr } from './modules/payroll-hr/index.js';

let w: World;
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zaki-commissions-'));
  w = await createWorld(({ db, audit, partners, treasury }) => {
    const { collections } = treasury;
    const commissions = createCommissions({ db, auditIsca: audit, partners, collections });
    const { files } = createFiles({
      db,
      store: diskStore(directory),
      takeSpace: async () => undefined,
    });
    const { source } = commissions;
    return [
      commissions.module,
      createPayrollHr({ db, files, audit, fiscal: fiscalDz, commissions: source }),
    ];
  });
});
afterAll(async () => {
  await w.close();
  await rm(directory, { recursive: true, force: true });
});
const on = (date: string) => void (w.clock.now = new Date(`${date}T09:00:00.000Z`));

it('takes a commission from the money of a client to the payslip of the seller', async () => {
  on('2026-06-15');
  const c = await w.company();
  const { id: accountId } = ok(
    await c.call(api.treasuryAccounts.create, {
      body: { code: 'BANQUE', name: 'Banque', kind: 'BANK' },
    }),
  );
  ok(await c.call(api.rubriques.installDefaults));
  const employee = ok(
    await c.call(api.employees.create, {
      body: {
        lastName: 'Belkacem',
        firstName: 'Amine',
        hiredOn: '2026-01-01',
        birthDate: '1990-05-17',
        socialSecurityNo: '900517160123',
        contract: { type: 'CDI', startsOn: '2026-01-01', baseSalary: '60000.00' },
      },
    }),
  );
  const rep = ok(
    await c.call(api.salesReps.create, {
      body: { code: 'R1', fullName: 'Amine Belkacem', userId: null, employeeId: employee.id },
    }),
  );
  const plan = ok(
    await c.call(api.commissionPlans.create, {
      body: {
        code: 'STD',
        name: 'Commerciaux',
        basis: 'COLLECTED_HT',
        tierMode: 'WHOLE',
        ladders: [{ familyId: null, tiers: [{ from: '0', rate: '2' }] }],
      },
    }),
  );
  ok(
    await c.call(api.commissionPlans.assign, {
      params: { id: plan.id },
      body: { salesRepId: rep.id, validFrom: '2026-01-01' },
    }),
  );
  const product = await c.product({ price: '1000.0000', cost: '600.0000' });
  const client = await c.client({ salesRepId: rep.id });
  const draft = () => c.draft('FACTURE', client.id, [{ productId: product.id, quantity: '100' }]);
  const part = { mode: 'BANK_TRANSFER', accountId, amount: '119000.0000', reference: 'VIR' };
  ok(await c.validate(await draft(), { body: { payment: { parts: [part] } } }));
  // Sold and not paid for, so it earns nothing.
  ok(await c.validate(await draft(), { body: {} }));

  on('2026-08-02');
  const params = { month: '2026-06' };
  const detail = { ...params, salesRepId: rep.id, planId: plan.id };
  const july = { body: { month: '2026-07' } };
  const before = ok(await c.call(api.payrollRuns.prepare, july));
  expect(before.totals.gross).toBe('60000.0000');

  const [row] = ok(await c.call(api.commissions.month, { params })).items;
  expect(row?.total).toBe('2000.0000');
  const items = [{ salesRepId: rep.id, planId: plan.id, expected: '2000.0000' }];
  ok(await c.call(api.commissions.validate, { params, body: { items } }));

  // The run prepared before the commission no longer says what is owed.
  const validate = (run: api.PayrollRun) =>
    c.call(api.payrollRuns.validate, {
      params: { id: run.id },
      body: { version: run.version, net: run.totals.net },
    });
  expect((await validate(before)).problem.code).toBe('payroll.total_changed');
  const run = ok(
    await c.call(api.payrollRuns.recalculate, {
      params: { id: before.id },
      body: { version: before.version },
    }),
  );
  expect(run.totals.gross).toBe('62000.0000');
  expect(ok(await c.call(api.commissions.detail, { params: detail })).state).toBe('TO_PAY');
  ok(await validate(run));

  const slip = ok(await c.call(api.payslips.get, { params: { id: run.payslips[0]?.id ?? '' } }));
  expect(slip.lines.find((line) => line.code === '240')?.amount).toBe('2000.0000');
  const paid = ok(await c.call(api.commissions.detail, { params: detail }));
  expect(paid).toMatchObject({ state: 'PAID', paidBy: 'PAYROLL' });

  on('2026-09-02');
  const august = ok(await c.call(api.payrollRuns.prepare, { body: { month: '2026-08' } }));
  expect(august.totals.gross).toBe('60000.0000');
});
