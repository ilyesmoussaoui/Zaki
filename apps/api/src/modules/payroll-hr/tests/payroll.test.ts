import { api } from '@zaki/contracts';
import { canonicalize } from '@zaki/fiscal-engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestTenant } from '../../../testing/index.js';
import { payrollPreflight, payrollRunSerializer } from '../index.js';
import { createWorld, type Caller, type World } from './harness.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w.close());

const person = (over: object = {}, contract: object = {}) => ({
  lastName: 'Testeur',
  firstName: 'Amel',
  hiredOn: '2024-01-01',
  birthDate: '1990-05-17',
  socialSecurityNo: '900517160123',
  biometricId: '101',
  jobTitle: 'Magasinier',
  rib: '00100000000000000000',
  bankName: 'BNA',
  contract: { type: 'CDI', startsOn: '2024-01-01', baseSalary: '60000.00', ...contract },
  ...over,
});
async function hire(call: Caller, over: object = {}, contract: object = {}) {
  const answer = await call(api.employees.create, { body: person(over, contract) });
  if (answer.status !== 201) throw new Error(answer.raw);
  return answer.body;
}
async function office(): Promise<{ tenant: TestTenant; call: Caller }> {
  const tenant = await w.company();
  const call = w.signIn(tenant);
  await call(api.rubriques.installDefaults);
  return { tenant, call };
}
const january = { body: { month: '2027-01' } };
async function prepare(call: Caller, month = '2027-01') {
  const answer = await call(api.payrollRuns.prepare, { body: { month } });
  if (answer.status !== 201) throw new Error(answer.raw);
  return answer.body;
}
async function validate(call: Caller, run: api.PayrollRun) {
  const answer = await call(api.payrollRuns.validate, {
    params: { id: run.id },
    body: { version: run.version, net: run.totals.net },
  });
  if (answer.status !== 200) throw new Error(answer.raw);
  return answer.body;
}

describe('a month of payroll', () => {
  it('goes from the file of an employee to a sealed run, the G50 and accounting', async () => {
    const { tenant, call } = await office();
    const amel = await hire(call);
    await hire(call, {
      lastName: 'Batisseur',
      firstName: 'Karim',
      contributionFund: 'CACOBATPH',
      biometricId: '102',
      socialSecurityNo: '880101160123',
    });
    expect(amel.code).toBe('E0001');

    const run = await prepare(call);
    expect(run).toMatchObject({ status: 'CALCULATED', runNo: 1, slips: 2, issues: [] });
    const slip = run.payslips.find((p) => p.employeeId === amel.id);
    // The worked example of fiscal-dz.md, section 10.2.
    expect(slip).toMatchObject({
      gross: '60000.0000',
      employeeContributions: '5400.0000',
      irg: '7042.0000',
      net: '47558.0000',
    });
    expect(run.totals.net).toBe('94891.0000');

    const paper = (await call(api.payslips.get, { params: { id: slip?.id ?? '' } })).body;
    expect(paper.lines.map((l) => l.code)).toEqual(['100', 'CNAS', 'IRG', 'CNAS']);
    expect(paper.netInWordsFr).toContain('quarante-sept mille');
    expect(paper.yearToDate.net).toBe('47558.0000');

    const done = await validate(call, run);
    expect(done).toMatchObject({ status: 'VALIDATED', sequenceNo: '1' });
    expect(done.recordHash).toHaveLength(64);

    const [entry] = await w.t.sql(
      `SELECT kind, base_ht::text, tax_amount::text, tax_point_date::text, declared_period::text
         FROM tax_entries WHERE tenant_id = $1`,
      [tenant.tenantId],
    );
    expect(entry).toEqual({
      kind: 'IRG_WITHHELD',
      base_ht: '109200.0000',
      tax_amount: '14084.0000',
      tax_point_date: '2027-01-31',
      declared_period: '2027-01-01',
    });
    const [event] = await w.t.sql<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM outbox_events WHERE tenant_id = $1 AND event_type = 'payroll.run.validated.v1'`,
      [tenant.tenantId],
    );
    expect(event?.payload).toMatchObject({
      number: 'PAIE-2027-01',
      label: 'Paie de janvier 2027',
      gross: '120000.0000',
      net: '94891.0000',
      contributions: [
        { fund: 'CNAS', employee: '10800.0000', employer: '31200.0000' },
        { fund: 'CACOBATPH', employee: '225.0000', employer: '7551.0000' },
      ],
      earningsByAccount: [{ accountCode: '631', amount: '120000.0000' }],
      otherChargesByAccount: [],
    });
  });

  it('can be hashed again from its rows, and betrays a changed payslip', async () => {
    const { tenant, call } = await office();
    await hire(call);
    const run = await validate(call, await prepare(call));
    const again = () =>
      w.t.db.withTenant(tenant, async (tx) => {
        const entry = await tx.iscaChainEntry.findFirstOrThrow({ where: { recordId: run.id } });
        const payload = (await payrollRunSerializer.payloads(tx, [run.id])).get(run.id);
        return { entry, payload };
      });
    const { entry, payload } = await again();
    expect(payload && canonicalize(payload)).toBe(entry.canonicalText);
    expect(entry.recordHash).toBe(run.recordHash);
    await w.t.sql(`BEGIN; SET LOCAL session_replication_role = replica;
      UPDATE payslips SET net_pay = net_pay + 1 WHERE run_id = '${run.id}'; COMMIT`);
    expect((await again()).payload).not.toEqual(payload);
    await expect(
      w.t.db.withTenant(tenant, (tx) =>
        tx.payslip.updateMany({ where: { runId: run.id }, data: { netPay: '1' } }),
      ),
    ).rejects.toThrow();
  });

  it('is validated once, and only with the total on screen', async () => {
    const { call } = await office();
    const amel = await hire(call);
    const run = await prepare(call);
    expect((await call(api.payrollRuns.prepare, january)).code).toBe('payroll.run_in_progress');
    const attempt = (body: object) =>
      call(api.payrollRuns.validate, {
        params: { id: run.id },
        body: { version: run.version, net: run.totals.net, ...body },
      });
    expect((await attempt({ net: '1.0000' })).code).toBe('payroll.total_changed');

    // Something changed after the calculation.
    await call(api.attendance.correct, {
      params: { employeeId: amel.id, date: '2027-01-04' },
      body: { kind: 'ABSENT', reason: 'Absence injustifiée' },
    });
    expect((await attempt({})).code).toBe('payroll.total_changed');
    const fresh = await call(api.payrollRuns.recalculate, {
      params: { id: run.id },
      body: { version: run.version },
    });
    expect(fresh.body.payslips[0]).toMatchObject({ gross: '57230.7200', absenceHours: '8.0000' });
    expect((await attempt({})).code).toBe('resource.version_conflict');
    await validate(call, fresh.body);
    expect((await attempt({ version: fresh.body.version + 1 })).code).toBe(
      'resource.invalid_state',
    );
  });

  it('is prepared once when two people press the button together', async () => {
    const { call } = await office();
    await hire(call);
    const answers = await Promise.all([1, 2, 3].map(() => call(api.payrollRuns.prepare, january)));
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409, 409]);
  });

  it('pays the base salary of a company that never opened the page of rubriques', async () => {
    const call = w.signIn(await w.company());
    await hire(call);
    expect((await prepare(call)).totals.net).toBe('47558.0000');
  });

  it('refuses a month that has not begun, and one without anybody', async () => {
    const { call } = await office();
    const at = (month: string) => call(api.payrollRuns.prepare, { body: { month } });
    expect((await at('2027-03')).code).toBe('payroll.month_not_started');
    expect((await at('2027-01')).code).toBe('payroll.no_employee');
  });

  it('blocks on a formula that fails, and names the rubrique', async () => {
    const { call } = await office();
    const amel = await hire(call);
    const created = await call(api.rubriques.create, {
      body: {
        code: '900',
        labelFr: 'Prime cassée',
        kind: 'EARNING',
        method: 'FORMULA',
        formula: '1000 / HS50',
        isContributory: true,
        irgRule: 'MONTHLY',
        appliesToAll: false,
        position: 900,
      },
    });
    await call(api.employees.assignRubrique, {
      params: { id: amel.id },
      body: { payItemId: created.body.id, validFrom: '2027-01-01' },
    });
    const run = await prepare(call);
    expect(run.issues).toMatchObject([
      {
        severity: 'BLOCKING',
        code: 'formula_error',
        employeeName: 'Testeur Amel',
        params: { rubrique: '900', reason: 'division_by_zero' },
      },
    ]);
    const refused = await call(api.payrollRuns.validate, {
      params: { id: run.id },
      body: { version: run.version, net: run.totals.net },
    });
    expect(refused.code).toBe('payroll.run_blocked');
    const gone = await call(api.payrollRuns.discard, {
      params: { id: run.id },
      body: { version: run.version },
    });
    expect(gone.status).toBe(204);
    expect((await prepare(call)).runNo).toBe(2);
  });
});

describe('commissions', () => {
  it('are paid once with the salary, and never again by a correction', async () => {
    const { call } = await office();
    const amel = await hire(call);
    const gone = await hire(call, {
      lastName: 'Partie',
      biometricId: '102',
      socialSecurityNo: '900517160124',
    });
    await call(api.employees.leave, {
      params: { id: gone.id },
      body: { version: gone.version, leftOn: '2026-12-31', reason: 'Démission' },
    });
    w.commissions.due = [
      { statementId: 'nov', employeeId: amel.id, month: '2026-11', amount: '2000.0000' },
      { statementId: 'jan', employeeId: amel.id, month: '2027-01', amount: '3000.0000' },
      { statementId: 'late', employeeId: amel.id, month: '2027-02', amount: '9000.0000' },
      { statementId: 'gone', employeeId: gone.id, month: '2026-12', amount: '700.0000' },
    ];
    w.commissions.paid = [];
    const run = await prepare(call);
    expect(run.totals.gross).toBe('65000.0000');
    expect(run.issues).toMatchObject([
      { code: 'commissions_unpaid', employeeId: gone.id, params: { amount: '700.0000' } },
    ]);
    expect(w.commissions.paid).toEqual([]);
    await validate(call, run);
    expect(w.commissions.paid).toEqual(['nov', 'jan']);
    // The month is computed again with what it paid, so there is no difference.
    expect((await call(api.payrollRuns.prepare, january)).code).toBe('payroll.nothing_to_correct');
    w.commissions.due = [];
  });

  it('must still be the same when the payroll is validated', async () => {
    const { call } = await office();
    const amel = await hire(call);
    const run = await prepare(call);
    w.commissions.due = [
      { statementId: 'new', employeeId: amel.id, month: '2027-01', amount: '500.0000' },
    ];
    const answer = await call(api.payrollRuns.validate, {
      params: { id: run.id },
      body: { version: run.version, net: run.totals.net },
    });
    expect(answer.code).toBe('payroll.total_changed');
    expect(w.commissions.paid).not.toContain('new');
    w.commissions.due = [];
  });
});

describe('a correction', () => {
  it('records the differences of a validated month and feeds the G50 with them', async () => {
    const { tenant, call } = await office();
    const amel = await hire(call);
    await validate(call, await prepare(call));
    expect((await call(api.payrollRuns.prepare, january)).code).toBe('payroll.nothing_to_correct');

    const { items } = (await call(api.rubriques.list)).body;
    const bonus = items.find((i) => i.code === '220');
    await call(api.employees.assignRubrique, {
      params: { id: amel.id },
      body: {
        payItemId: bonus?.id,
        value: '18000.00',
        validFrom: '2027-01-01',
        validTo: '2027-01-31',
      },
    });
    const correction = await prepare(call);
    expect(correction).toMatchObject({ runNo: 2, slips: 1 });
    // 18000 less 9 %, then 10 % of the rest.
    expect(correction.totals).toMatchObject({
      gross: '18000.0000',
      employeeContributions: '1620.0000',
      irg: '1638.0000',
      net: '14742.0000',
    });
    await validate(call, correction);
    const entries = await w.t.sql(
      'SELECT tax_amount::text FROM tax_entries WHERE tenant_id = $1 ORDER BY id',
      [tenant.tenantId],
    );
    expect(entries).toEqual([{ tax_amount: '7042.0000' }, { tax_amount: '1638.0000' }]);

    const year = (await call(api.payrollDeclarations.year, { query: { year: '2027' } })).body;
    expect(year.months[0]).toMatchObject({
      period: '2027-01',
      validated: true,
      headcount: 1,
      irg: '8680.0000',
      dueOn: '2027-03-02',
      lines: [{ scheme: 'CNAS', headcount: 1, base: '78000.0000', employee: '7020.0000' }],
    });
    expect(year.halfYears[0]?.base).toBe('78000.0000');
  });
});

describe('advances', () => {
  it('are taken month after month, and only once each month', async () => {
    const { call } = await office();
    const amel = await hire(call);
    const granted = await call(api.employees.grantAdvance, {
      params: { id: amel.id },
      body: { grantedOn: '2027-01-10', amount: '30000.00', instalments: 2 },
    });
    const [advance] = granted.body.advances;
    const run = await prepare(call);
    expect(run.payslips[0]).toMatchObject({ otherDeductions: '15000.0000', net: '32558.0000' });
    await validate(call, run);
    // A correction of January does not take the second half.
    expect((await call(api.payrollRuns.prepare, january)).code).toBe('payroll.nothing_to_correct');
    const after = (await call(api.employees.get, { params: { id: amel.id } })).body;
    expect(after.advances[0]).toMatchObject({ recovered: '15000.0000', remaining: '15000.0000' });
    const cancel = await call(api.employees.cancelAdvance, {
      params: { id: amel.id, advanceId: advance?.id ?? '' },
    });
    expect(cancel.code).toBe('payroll.advance_started');
    const february = await prepare(call, '2027-02');
    expect(february.payslips[0]).toMatchObject({
      otherDeductions: '15000.0000',
      previousNet: '32558.0000',
    });
  });
});

describe('attendance', () => {
  const content = [
    'Matricule;Date;Heure',
    '101;03/01/2027;08:00',
    '101;03/01/2027;17:00',
    '101;04/01/2027;08:00',
    '101;04/01/2027;19:00',
    '101;06/01/2027;08:00',
    '777;06/01/2027;08:00',
  ].join('\n');
  const file = { fileName: 'pointeuse.csv', content, month: '2027-01' };

  it('is previewed, imported, corrected, then paid', async () => {
    const { call } = await office();
    const amel = await hire(call);
    await hire(call, { lastName: 'Silencieux', biometricId: '102', socialSecurityNo: null });
    const preview = (await call(api.attendance.preview, { body: file })).body;
    expect(preview).toMatchObject({
      period: { from: '2027-01-03', to: '2027-01-06' },
      rows: 6,
      days: 4,
      employees: 1,
      missingPunches: 1,
      rejected: 1,
      silent: [{ name: 'Silencieux Amel' }],
    });
    const imported = await call(api.attendance.import, {
      body: { ...file, layout: preview.layout },
    });
    expect(imported).toMatchObject({ status: 201, body: { fileName: 'pointeuse.csv', days: 4 } });

    const read = async () =>
      (await call(api.attendance.month, { query: { month: '2027-01' } })).body;
    const row = (await read()).rows.find((r) => r.employeeId === amel.id);
    expect(row?.days[3]).toMatchObject({
      checkIn: '08:00',
      checkOut: '19:00',
      overtime50: '2.0000',
    });
    expect(row?.days[4]).toMatchObject({ nature: 'WORK', absenceHours: '8.0000' });
    expect(row?.days[5]).toMatchObject({ anomaly: 'MISSING_PUNCH', workedHours: '8.0000' });
    expect(row?.totals).toMatchObject({ overtime: '2.0000', absenceHours: '8.0000', anomalies: 1 });

    const fixed = await call(api.attendance.correct, {
      params: { employeeId: amel.id, date: '2027-01-06' },
      body: { kind: 'PRESENT', checkIn: '08:00', checkOut: '16:00' },
    });
    expect(fixed.body).toMatchObject({ corrected: true, workedHours: '7.0000', anomaly: null });
    // The same file again keeps what a person corrected.
    await call(api.attendance.import, { body: { ...file, layout: preview.layout } });
    const again = (await read()).rows.find((r) => r.employeeId === amel.id);
    expect(again?.days[5]).toMatchObject({ corrected: true, workedHours: '7.0000' });

    const run = await prepare(call);
    const slip = run.payslips.find((p) => p.employeeId === amel.id);
    // 9 hours missing and 2 hours at 150 %, at 346.1605 DA an hour.
    expect(slip).toMatchObject({ absenceHours: '9.0000', gross: '57923.0400' });
  });

  it('refuses a file without one usable line', async () => {
    const { call } = await office();
    const empty = { ...file, content: 'rien\ndu tout' };
    const { layout } = (await call(api.attendance.preview, { body: empty })).body;
    const answer = await call(api.attendance.import, { body: { ...empty, layout } });
    expect(answer.code).toBe('payroll.attendance_file_empty');
  });
});

describe('leave', () => {
  it('is requested, granted, and unpaid leave comes off the pay', async () => {
    const { call } = await office();
    const amel = await hire(call);
    const ask = (kind: string, startsOn: string, endsOn: string) =>
      call(api.leaves.request, { body: { employeeId: amel.id, kind, startsOn, endsOn } });
    const { body: leave } = await ask('UNPAID', '2027-01-17', '2027-01-21');
    expect(leave).toMatchObject({ status: 'REQUESTED', days: '5.0000' });
    expect((await ask('ANNUAL', '2027-01-21', '2027-01-25')).code).toBe('payroll.leave_overlap');
    expect((await prepare(call)).payslips[0]?.gross).toBe('60000.0000');

    const decide = (status: string, version: number) =>
      call(api.leaves.decide, { params: { id: leave.id }, body: { status, version } });
    expect((await decide('APPROVED', 1)).body.status).toBe('APPROVED');
    expect((await decide('REFUSED', 2)).code).toBe('resource.invalid_state');
    const [run] = (await call(api.payrollRuns.list, { query: { year: '2027' } })).body.items;
    const fresh = await call(api.payrollRuns.recalculate, {
      params: { id: run?.id ?? '' },
      body: { version: run?.version },
    });
    expect(fresh.body.payslips[0]?.absenceHours).toBe('40.0000');
  });
});

describe('declarations', () => {
  it('blocks a DAS that the fund would refuse, then writes both files', async () => {
    const { tenant, call } = await office();
    await hire(call);
    await validate(call, await prepare(call));
    const query = { year: '2027', fund: 'CNAS' };
    const body = { year: 2027, fund: 'CNAS' };
    const before = (await call(api.payrollDeclarations.das, { query })).body;
    expect(before.issues.map((i) => i.params?.field)).toEqual([
      'cnasEmployerNumber',
      'cnasPaymentCentre',
    ]);
    expect((await call(api.payrollDeclarations.exportDas, { body })).code).toBe(
      'payroll.declaration_blocked',
    );
    await w.t.sql("UPDATE dossiers SET cnas_employer_number = '1612345678' WHERE id = $1", [
      tenant.dossierId,
    ]);
    const settings = (await call(api.payrollSetup.get)).body;
    const { cnasEmployerNumber, cacobatphNumber, ...editable } = settings;
    expect([cnasEmployerNumber, cacobatphNumber]).toEqual(['1612345678', null]);
    const saved = await call(api.payrollSetup.update, {
      body: { ...editable, cnasPaymentCentre: '16001' },
    });
    expect(saved.body).toMatchObject({ version: 1, cnasPaymentCentre: '16001' });

    const made = await call(api.payrollDeclarations.exportDas, { body });
    expect(made.body.items.map((f) => f.fileName)).toEqual([
      'D27E1612345678.TXT',
      'D27S1612345678.TXT',
    ]);
    const detail = await call(api.payrollDeclarations.download, {
      params: { id: made.body.items[1]?.id ?? '' },
    });
    expect(detail.raw).toContain('900517160123TESTEUR');
    expect(detail.raw).toContain('021J0006000000');

    const month = await call(api.payrollDeclarations.exportMonth, {
      body: { month: '2027-01', fund: 'CNAS' },
    });
    const list = await call(api.payrollDeclarations.download, {
      params: { id: month.body.items[0]?.id ?? '' },
    });
    expect(list.raw).toContain('Testeur Amel;21;60000.00;5400.00;15600.00;21000.00');
    const none = await call(api.payrollDeclarations.exportMonth, {
      body: { month: '2027-01', fund: 'CACOBATPH' },
    });
    expect(none.code).toBe('payroll.nothing_to_declare');
  });

  it('prepares the certificate for a sick employee', async () => {
    const { call } = await office();
    const amel = await hire(call);
    await validate(call, await prepare(call));
    const query = { employeeId: amel.id, lastWorkedOn: '2027-02-10' };
    const ats = (await call(api.payrollDeclarations.ats, { query })).body;
    expect(ats.months).toHaveLength(12);
    expect(ats.months.at(-1)).toMatchObject({
      period: '2027-01',
      days: '21.0000',
      base: '60000.0000',
      employeeShare: '5400.0000',
      missing: false,
    });
    expect(ats.issues.map((i) => [i.severity, i.code])).toEqual([
      ['BLOCKING', 'employer_missing_field'],
      ['WARNING', 'month_missing'],
    ]);
  });

  it('lists the transfers of a validated run', async () => {
    const { call } = await office();
    await hire(call);
    await hire(call, {
      lastName: 'Sanscompte',
      rib: null,
      socialSecurityNo: null,
      biometricId: null,
    });
    const run = await prepare(call);
    const at = { params: { id: run.id } };
    expect((await call(api.payrollRuns.transfers, at)).code).toBe('resource.invalid_state');
    await validate(call, run);
    expect((await call(api.payrollRuns.transfers, at)).body).toMatchObject({
      total: '47558.0000',
      count: 1,
      issues: [{ code: 'no_account', employeeName: 'Sanscompte Amel' }],
    });
    const { raw } = await call(api.payrollRuns.transferFile, at);
    expect(raw).toContain('E0001;Testeur Amel;BNA;001 00000 0000000000 00;47558.00');
  });
});

describe('employees', () => {
  it('end one contract when the next begins, and end everything when they leave', async () => {
    const { call } = await office();
    const amel = await hire(call);
    const raised = await call(api.employees.addContract, {
      params: { id: amel.id },
      body: { type: 'CDI', startsOn: '2027-02-01', baseSalary: '70000.00' },
    });
    expect(raised.body.contracts.map((c) => [c.startsOn, c.endsOn, c.baseSalary])).toEqual([
      ['2027-02-01', null, '70000.0000'],
      ['2024-01-01', '2027-01-31', '60000.0000'],
    ]);
    expect((await prepare(call)).payslips[0]?.gross).toBe('60000.0000');
    expect((await prepare(call, '2027-02')).payslips[0]?.gross).toBe('70000.0000');
    const left = await call(api.employees.leave, {
      params: { id: amel.id },
      body: { leftOn: '2027-01-14', reason: 'Démission', version: amel.version },
    });
    expect(left.body).toMatchObject({ leftOn: '2027-01-14' });
    const { body } = await call(api.employees.list, { query: {} });
    expect([body.items.length, body.present, body.left]).toEqual([0, 0, 1]);
  });

  it('refuses inconsistent dates and two workers with one badge', async () => {
    const { call } = await office();
    await hire(call);
    const add = (over: object, contract: object = {}) =>
      call(api.employees.create, { body: person(over, contract) });
    expect((await add({})).code).toBe('resource.already_exists');
    expect((await add({ biometricId: null }, { type: 'CDD' })).fields).toEqual([
      { path: 'endsOn', code: 'required' },
    ]);
    expect((await add({ biometricId: null }, { startsOn: '2020-01-01' })).fields).toEqual([
      { path: 'contract.startsOn', code: 'before_hiring' },
    ]);
  });
});

describe('rights', () => {
  const read = ['payroll.employee.read', 'payroll.employee.manage'];

  it('hides pay from those who may only read the files of employees', async () => {
    const { tenant, call } = await office();
    const amel = await hire(call);
    const clerk = w.signIn(tenant, read);
    const file = (await clerk(api.employees.get, { params: { id: amel.id } })).body;
    expect(file).toMatchObject({ baseSalary: null, rib: null, rubriques: [], advances: [] });
    expect(file.contracts[0]?.baseSalary).toBeNull();
    expect((await clerk(api.payrollRuns.prepare, january)).status).toBe(403);
    expect((await clerk(api.payrollRuns.list, { query: { year: '2027' } })).status).toBe(403);
    const change = (body: object) =>
      clerk(api.employees.update, { params: { id: amel.id }, body: { version: 1, ...body } });
    expect((await change({ rib: '00100000000000000001' })).code).toBe('auth.forbidden');
    expect((await change({ phone: '0550 00 00 00' })).body.phone).toBe('0550 00 00 00');
    // The other user still has the version from before.
    expect((await change({ phone: null })).code).toBe('resource.version_conflict');
  });

  it('leaves no salary or number in the journal', async () => {
    const { tenant, call } = await office();
    await hire(call);
    await validate(call, await prepare(call));
    const rows = await w.t.sql('SELECT * FROM audit_logs WHERE tenant_id = $1', [tenant.tenantId]);
    expect(rows.length).toBeGreaterThan(3);
    const text = JSON.stringify(rows, (_, v) => (typeof v === 'bigint' ? String(v) : v));
    for (const secret of ['60000', '47558', '900517160123', '00100000000000000000']) {
      expect(text).not.toContain(secret);
    }
  });

  it('never crosses companies', async () => {
    const [a, b] = [await office(), await office()];
    const amel = await hire(a.call);
    const run = await prepare(a.call);
    const at = (id: string) => ({ params: { id } });
    expect((await b.call(api.employees.get, at(amel.id))).status).toBe(404);
    expect((await b.call(api.payrollRuns.get, at(run.id))).status).toBe(404);
    expect((await b.call(api.payslips.get, at(run.payslips[0]?.id ?? ''))).status).toBe(404);
  });

  it('disappears with the module, and comes back intact', async () => {
    const { tenant, call } = await office();
    const amel = await hire(call);
    await prepare(call);
    const warnings = await w.t.db.withPlatform(async (tx) => {
      await w.t.db.setTenant(tx, tenant.tenantId);
      return payrollPreflight.run(tx, tenant.tenantId);
    });
    expect(warnings).toEqual({
      blockers: [],
      warnings: [{ code: 'preflight.payroll_hr.open_run', count: 1 }],
    });
    w.setModule(false);
    try {
      expect((await call(api.employees.get, { params: { id: amel.id } })).status).toBe(404);
      expect((await call(api.payrollRuns.prepare, january)).status).toBe(404);
    } finally {
      w.setModule(true);
    }
    expect((await call(api.employees.get, { params: { id: amel.id } })).body).toEqual(amel);
  });
});
