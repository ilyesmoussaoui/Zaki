import type { api, BodyOf } from '@zaki/contracts';
import {
  amountInWordsFr,
  D,
  Decimal,
  sum,
  toAmount,
  ZERO,
  type LegalRuleset,
} from '@zaki/fiscal-engine';
import type { FileAnswer } from '@zaki/contracts';
import { recordAudit, type Prisma } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import { amount, exact, found, fullName, toDb } from '../convert.js';
import {
  addMonths,
  firstDay,
  lastDay,
  monthOf,
  period,
  periodOf,
  yearOf,
  type Period,
} from '../domain/calendar.js';
import { fundOf } from '../domain/das.js';
import { difference, FIGURES, NOTHING, totalsOf, type SlipFigures } from '../domain/figures.js';
import { csv, money, type TextFile } from '../domain/files.js';
import type { CommissionDue, Deps, Scope, TenantTx } from '../ports.js';
import { payloadToValidate } from '../serializer.js';
import { ensureRubriques } from './rubriques.js';
import { timeRules } from './settings.js';
import {
  computationFrom,
  computationOf,
  computeMonth,
  figuresFrom,
  identityFrom,
  standingMonth,
  withLines,
  type ComputedSlip,
  type StoredSlip,
} from './slips.js';
import { staffOf } from './staff.js';

type Run = api.PayrollRun;
type Summary = api.PayrollRunSummary;
type Issue = api.HrIssue;

const withSummary = {
  validatedBy: { select: { fullName: true } },
  _count: { select: { payslips: true } },
} as const;
type Row = Prisma.PayrollRunGetPayload<{ include: typeof withSummary }>;
const periodOfRun = (row: { periodYear: number; periodMonth: number }): Period =>
  period(row.periodYear, row.periodMonth);

const summary = (row: Row): Summary => {
  const gross = exact(row.totalGross);
  const employee = exact(row.totalEmployeeContributions);
  const employer = exact(row.totalEmployerContributions);
  const irg = exact(row.totalIrg);
  const net = exact(row.totalNet);
  return {
    id: row.id,
    period: periodOfRun(row),
    runNo: row.runNo,
    status: row.status,
    correctsId: row.correctsId,
    slips: row._count.payslips,
    totals: {
      gross: toAmount(gross),
      employeeContributions: toAmount(employee),
      employerContributions: toAmount(employer),
      irg: toAmount(irg),
      otherDeductions: toAmount(gross.minus(employee).minus(irg).minus(net)),
      net: toAmount(net),
      cost: toAmount(gross.plus(employer)),
    },
    validatedAt: row.validatedAt?.toISOString() ?? null,
    validatedBy: row.validatedBy?.fullName ?? null,
    sequenceNo: row.sequenceNo?.toString() ?? null,
    recordHash: row.recordHash,
    version: row.version,
  };
};

export const listRuns = ({ db }: Deps, ctx: TenantContext, year: number) => {
  const { tenantId, dossierId } = inDossier(ctx);
  const mine = { tenantId, dossierId };
  return db.withTenant(ctx, async (tx) => {
    const rows = await tx.payrollRun.findMany({
      where: { ...mine, periodYear: year, status: { not: 'DISCARDED' } },
      include: withSummary,
      orderBy: [{ periodMonth: 'desc' }, { runNo: 'desc' }],
    });
    const last = await tx.payrollRun.findFirst({
      where: { ...mine, status: 'VALIDATED', correctsId: null },
      orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }],
    });
    const today = toDb(ctx.fiscalDate);
    return {
      items: rows.map(summary),
      next: last ? addMonths(periodOfRun(last), 1) : periodOf(ctx.fiscalDate),
      employees: await tx.employee.count({
        where: {
          ...mine,
          hiredOn: { lte: today },
          OR: [{ leftOn: null }, { leftOn: { gte: today } }],
        },
      }),
    };
  });
};

/** Net pay of a month by employee, as validated. */
async function netOf(
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
  month: Period,
): Promise<Map<string, Decimal>> {
  const rows = await tx.payslip.findMany({
    where: {
      tenantId,
      dossierId,
      run: { periodYear: yearOf(month), periodMonth: monthOf(month), status: 'VALIDATED' },
    },
    select: { employeeId: true, netPay: true },
  });
  const nets = new Map<string, Decimal>();
  for (const { employeeId, netPay } of rows) {
    nets.set(employeeId, (nets.get(employeeId) ?? ZERO).plus(exact(netPay)));
  }
  return nets;
}

/** Someone in the company without a contract gets no payslip, which nobody would notice. */
async function withoutContract(tx: TenantTx, scope: Scope, month: Period): Promise<Issue[]> {
  const staff = await staffOf(tx, scope, month, await timeRules(tx, scope));
  return staff
    .filter((s) => !s.contract)
    .map(({ row }) => ({
      severity: 'BLOCKING',
      code: 'no_contract',
      employeeId: row.id,
      employeeName: fullName(row),
    }));
}

const commissionsDue = async (
  { commissions }: Deps,
  tx: TenantTx,
  scope: DossierContext,
  month: Period,
): Promise<readonly CommissionDue[]> => commissions?.due(tx, scope, { month }) ?? [];

function totalByEmployee(due: readonly CommissionDue[]): Map<string, Decimal> {
  const totals = new Map<string, Decimal>();
  for (const { employeeId, amount: value } of due) {
    totals.set(employeeId, (totals.get(employeeId) ?? ZERO).plus(D(value)));
  }
  return totals;
}

/** A rep who has left has no payslip to carry the commissions still due. */
async function withoutSlip(
  deps: Deps,
  tx: TenantTx,
  scope: DossierContext,
  month: Period,
  paid: ReadonlySet<string>,
): Promise<Issue[]> {
  const owed = totalByEmployee(await commissionsDue(deps, tx, scope, month));
  const missed = [...owed].filter(([id, total]) => !paid.has(id) && !total.isZero());
  if (missed.length === 0) return [];
  const { tenantId, dossierId } = scope;
  const people = await tx.employee.findMany({
    where: { tenantId, dossierId, id: { in: missed.map(([id]) => id) } },
  });
  const names = new Map(people.map((row) => [row.id, fullName(row)]));
  return missed.map(([employeeId, total]) => ({
    severity: 'WARNING',
    code: 'commissions_unpaid',
    employeeId,
    employeeName: names.get(employeeId) ?? null,
    params: { amount: toAmount(total) },
  }));
}

const issuesOf = (slips: readonly StoredSlip[]): Issue[] =>
  slips.flatMap((slip) =>
    computationFrom(slip).issues.map((issue) => ({
      ...issue,
      employeeId: slip.employeeId,
      employeeName: identityFrom(slip).name ?? null,
    })),
  );

const bySeverity = (a: Issue, b: Issue) => a.severity.localeCompare(b.severity);

async function readRun(deps: Deps, tx: TenantTx, scope: DossierContext, id: string): Promise<Run> {
  const { tenantId, dossierId } = scope;
  const row = found(
    await tx.payrollRun.findFirst({
      where: { tenantId, dossierId, id },
      include: { ...withSummary, ruleset: true, payslips: { include: withLines } },
    }),
  );
  const month = periodOfRun(row);
  const previous = await netOf(tx, scope, addMonths(month, -1));
  const open = row.status === 'CALCULATED' && row.correctsId === null;
  return {
    ...summary(row),
    payslips: row.payslips
      .map((slip) => {
        const { code, name, name_ar: nameAr, job_title: jobTitle } = identityFrom(slip);
        return {
          id: slip.id,
          employeeId: slip.employeeId,
          code: code ?? '',
          name: name ?? '',
          nameAr: nameAr ?? null,
          jobTitle: jobTitle ?? null,
          workedDays: amount(slip.workedDays),
          absenceHours: computationFrom(slip).absenceHours,
          gross: amount(slip.grossSalary),
          employeeContributions: amount(slip.employeeContributions),
          irg: amount(slip.irgAmount),
          otherDeductions: amount(slip.otherDeductions),
          net: amount(slip.netPay),
          previousNet: row.correctsId ? null : optional(previous.get(slip.employeeId)),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    issues: [
      ...issuesOf(row.payslips),
      ...(open ? await withoutContract(tx, scope, month) : []),
      ...(open
        ? await withoutSlip(deps, tx, scope, month, new Set(row.payslips.map((s) => s.employeeId)))
        : []),
    ].sort(bySeverity),
    ruleset: { code: row.ruleset.code, version: row.ruleset.version },
  };
}
const optional = (value: Decimal | undefined) => (value ? toAmount(value) : null);

export const getRun = (deps: Deps, ctx: TenantContext, id: string): Promise<Run> =>
  deps.db.withTenant(ctx, (tx) => readRun(deps, tx, inDossier(ctx), id));

// Computing ----------------------------------------------------------------------------

/** What the run must hold: the whole month, or what differs from the validated one. */
async function slipsFor(
  tx: TenantTx,
  scope: DossierContext,
  month: Period,
  ruleset: LegalRuleset,
  isCorrection: boolean,
  due: readonly CommissionDue[],
): Promise<ComputedSlip[]> {
  const rules = await timeRules(tx, scope);
  if (!isCorrection) {
    const owed = totalByEmployee(due);
    return (await computeMonth(tx, scope, month, ruleset, rules, null, owed)).slips;
  }
  const standing = await standingMonth(tx, scope, month);
  const figures = new Map([...standing].map(([id, s]) => [id, s.figures]));
  const paid = new Map([...standing].map(([id, s]) => [id, s.commissions]));
  const { slips } = await computeMonth(tx, scope, month, ruleset, rules, figures, paid);
  const now = new Set(slips.map((s) => s.employeeId));
  const gone = [...standing]
    .filter(([id]) => !now.has(id))
    .map(([employeeId, { last }]): ComputedSlip => ({
      employeeId,
      contractId: last.contractId,
      identity: identityFrom(last),
      figures: NOTHING,
      variables: {},
      paysCommissions: true,
      issues: [],
    }));
  return [...slips, ...gone].flatMap((slip) => {
    const change = difference(slip.figures, figures.get(slip.employeeId) ?? NOTHING);
    return change ? [{ ...slip, figures: change }] : [];
  });
}

const slipColumns = ({ figures }: SlipFigures) => ({
  workedDays: toAmount(figures.workedDays),
  workedHours: toAmount(figures.workedHours),
  grossSalary: toAmount(figures.grossSalary),
  contributionBase: toAmount(figures.contributionBase),
  employeeContributions: toAmount(figures.employeeContributions),
  employerContributions: toAmount(figures.employerContributions),
  irgBase: toAmount(figures.irgBase),
  irgAmount: toAmount(figures.irgAmount),
  otherDeductions: toAmount(figures.otherDeductions),
  netPay: toAmount(figures.netPay),
  netPayInWordsFr: figures.netPay.isNeg() ? null : amountInWordsFr(toAmount(figures.netPay)),
});

async function writeSlips(
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
  runId: string,
  slips: readonly ComputedSlip[],
): Promise<void> {
  await tx.payslip.deleteMany({ where: { tenantId, dossierId, runId } });
  const rows = await tx.payslip.createManyAndReturn({
    data: slips.map((slip) => ({
      tenantId,
      dossierId,
      runId,
      employeeId: slip.employeeId,
      contractId: slip.contractId,
      ...slipColumns(slip.figures),
      identity: slip.identity,
      computation: computationOf(slip) as unknown as Prisma.InputJsonObject,
    })),
    select: { id: true, employeeId: true },
  });
  const ids = new Map(rows.map((r) => [r.employeeId, r.id]));
  await tx.payslipLine.createMany({
    data: slips.flatMap((slip) =>
      slip.figures.lines.map((line, index) => ({
        tenantId,
        dossierId,
        payslipId: ids.get(slip.employeeId) ?? '',
        lineNo: index + 1,
        payItemId: line.payItemId,
        salaryAdvanceId: line.salaryAdvanceId,
        code: line.code,
        label: line.label,
        labelAr: line.labelAr,
        kind: line.kind,
        base: line.base && toAmount(line.base),
        rate: line.rate && toAmount(line.rate),
        units: line.units && toAmount(line.units),
        amount: toAmount(line.amount),
      })),
    ),
  });
}

const runTotals = (slips: readonly ComputedSlip[]) => {
  const totals = totalsOf(slips.map((s) => s.figures));
  return {
    totalGross: toAmount(totals.gross),
    totalEmployeeContributions: toAmount(totals.employeeContributions),
    totalEmployerContributions: toAmount(totals.employerContributions),
    totalIrg: toAmount(totals.irg),
    totalNet: toAmount(totals.net),
  };
};

/** One payroll at a time in a company, so two people cannot prepare the same month. */
const lockPayroll = (tx: TenantTx, { dossierId }: Scope) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payroll:${dossierId}`}, 0))`;

export async function prepareRun(
  deps: Deps,
  tx: TenantTx,
  ctx: TenantContext,
  month: Period,
): Promise<Run> {
  const { fiscal } = deps;
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  if (firstDay(month) > ctx.fiscalDate) throw new AppError('payroll.month_not_started');
  await lockPayroll(tx, scope);
  const runs = await tx.payrollRun.findMany({
    where: { tenantId, dossierId, periodYear: yearOf(month), periodMonth: monthOf(month) },
  });
  if (runs.some((r) => r.status === 'CALCULATED' || r.status === 'DRAFT')) {
    throw new AppError('payroll.run_in_progress');
  }
  const ordinary = runs.find((r) => r.status === 'VALIDATED' && r.correctsId === null);
  // A correction applies the law under which the month was paid.
  const ruleset = ordinary
    ? await fiscal.rulesetById(tx, ordinary.rulesetId)
    : await fiscal.rulesetOn(tx, lastDay(month));
  const due = ordinary ? [] : await commissionsDue(deps, tx, scope, month);
  await ensureRubriques(tx, ctx);
  const slips = await slipsFor(tx, scope, month, ruleset, ordinary !== undefined, due);
  if (slips.length === 0) {
    throw new AppError(ordinary ? 'payroll.nothing_to_correct' : 'payroll.no_employee');
  }
  const { id } = await tx.payrollRun.create({
    data: {
      tenantId,
      dossierId,
      periodYear: yearOf(month),
      periodMonth: monthOf(month),
      runNo: Math.max(0, ...runs.map((r) => r.runNo)) + 1,
      status: 'CALCULATED',
      rulesetId: ruleset.id,
      correctsId: ordinary?.id ?? null,
      ...runTotals(slips),
    },
  });
  await writeSlips(tx, scope, id, slips);
  await journal(tx, ctx, 'prepared', id, month, slips.length);
  return readRun(deps, tx, scope, id);
}

/** No amount in the journal: more people may read it than the payroll. */
const journal = (
  tx: TenantTx,
  ctx: TenantContext,
  action: string,
  id: string,
  month: Period,
  slips: number,
) =>
  recordAudit(tx, ctx, {
    action: `payroll.run.${action}`,
    entityType: 'payroll_run',
    entityId: id,
    after: { month, slips },
  });

async function openRun(tx: TenantTx, scope: Scope, id: string, version: number) {
  const { tenantId, dossierId } = scope;
  await lockPayroll(tx, scope);
  const row = found(await tx.payrollRun.findFirst({ where: { tenantId, dossierId, id } }));
  if (row.status !== 'CALCULATED' && row.status !== 'DRAFT') {
    throw new AppError('resource.invalid_state');
  }
  if (row.version !== version) throw new AppError('resource.version_conflict');
  return row;
}

const rulesetFor = (
  { fiscal }: Pick<Deps, 'fiscal'>,
  tx: TenantTx,
  row: { rulesetId: string; correctsId: string | null; periodYear: number; periodMonth: number },
) =>
  row.correctsId
    ? fiscal.rulesetById(tx, row.rulesetId)
    : fiscal.rulesetOn(tx, lastDay(periodOfRun(row)));

export const recalculateRun = (
  deps: Deps,
  ctx: TenantContext,
  id: string,
  version: number,
): Promise<Run> => {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  return deps.db.withTenant(ctx, async (tx) => {
    const row = await openRun(tx, scope, id, version);
    const month = periodOfRun(row);
    const ruleset = await rulesetFor(deps, tx, row);
    const due = row.correctsId ? [] : await commissionsDue(deps, tx, scope, month);
    await ensureRubriques(tx, ctx);
    const slips = await slipsFor(tx, scope, month, ruleset, row.correctsId !== null, due);
    if (slips.length === 0) {
      throw new AppError(row.correctsId ? 'payroll.nothing_to_correct' : 'payroll.no_employee');
    }
    await writeSlips(tx, scope, id, slips);
    await tx.payrollRun.updateMany({
      where: { tenantId, dossierId, id },
      data: {
        ...runTotals(slips),
        rulesetId: ruleset.id,
        status: 'CALCULATED',
        version: { increment: 1 },
      },
    });
    await journal(tx, ctx, 'recalculated', id, month, slips.length);
    return readRun(deps, tx, scope, id);
  });
};

export const discardRun = (
  { db }: Deps,
  ctx: TenantContext,
  id: string,
  version: number,
): Promise<null> => {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  return db.withTenant(ctx, async (tx) => {
    const row = await openRun(tx, scope, id, version);
    await tx.payslip.deleteMany({ where: { tenantId, dossierId, runId: id } });
    await tx.payrollRun.updateMany({
      where: { tenantId, dossierId, id },
      data: { status: 'DISCARDED', version: { increment: 1 } },
    });
    await journal(tx, ctx, 'discarded', id, periodOfRun(row), 0);
    return null;
  });
};

// Validating ---------------------------------------------------------------------------

/** The payslips on screen are still what the current data gives. */
function isCurrent(stored: readonly StoredSlip[], computed: readonly ComputedSlip[]): boolean {
  if (stored.length !== computed.length) return false;
  const byEmployee = new Map(stored.map((s) => [s.employeeId, figuresFrom(s)]));
  return computed.every(({ employeeId, figures: now }) => {
    const before = byEmployee.get(employeeId);
    return (
      before !== undefined &&
      FIGURES.every((key) => before.figures[key].eq(now.figures[key])) &&
      before.lines.length === now.lines.length &&
      before.lines.every(
        (line, i) => line.code === now.lines[i]?.code && line.amount.eq(now.lines[i].amount),
      )
    );
  });
}

const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

function byKey<T>(
  items: readonly T[],
  key: (item: T) => string,
  value: (item: T) => Decimal,
): [string, Decimal][] {
  const totals = new Map<string, Decimal>();
  for (const item of items) {
    totals.set(key(item), (totals.get(key(item)) ?? ZERO).plus(value(item)));
  }
  return [...totals].sort(([a], [b]) => (a < b ? -1 : 1));
}

async function announce(
  tx: TenantTx,
  scope: Scope,
  run: { id: string; month: Period; runNo: number; correctsId: string | null },
  slips: readonly SlipFigures[],
): Promise<void> {
  const { month } = run;
  const lines = slips.flatMap((s) => s.lines);
  const items = await tx.payItem.findMany({
    where: { tenantId: scope.tenantId, dossierId: scope.dossierId },
    select: { id: true, glAccountCode: true },
  });
  const accounts = new Map(items.map((i) => [i.id, i.glAccountCode]));
  const byAccount = (kind: string) =>
    byKey(
      lines.filter((l) => l.kind === kind && l.payItemId !== null),
      (l) => accounts.get(l.payItemId ?? '') ?? '',
      (l) => l.amount,
    ).map(([code, total]) => ({ accountCode: code || null, amount: toAmount(total) }));
  const statutory = lines.filter((l) => fundOf(l.code) !== null && l.payItemId === null);
  const totals = totalsOf(slips);
  await publishDomainEvent(tx, {
    tenantId: scope.tenantId,
    dossierId: scope.dossierId,
    type: 'payroll.run.validated.v1',
    aggregateType: 'payroll_run',
    aggregateId: run.id,
    payload: {
      date: lastDay(month),
      number: `PAIE-${month}${run.runNo > 1 ? `-${run.runNo}` : ''}`,
      label: `${run.correctsId ? 'Paie rectificative' : 'Paie'} de ${MONTHS[monthOf(month) - 1]} ${yearOf(month)}`,
      year: yearOf(month),
      month: monthOf(month),
      gross: toAmount(totals.gross),
      irg: toAmount(totals.irg),
      otherDeductions: toAmount(totals.otherDeductions),
      net: toAmount(totals.net),
      contributions: (['CNAS', 'CACOBATPH'] as const).flatMap((fund) => {
        const mine = statutory.filter((l) => fundOf(l.code) === fund);
        const paidBy = (kind: string) =>
          toAmount(sum(mine.filter((l) => l.kind === kind).map((l) => l.amount)));
        return mine.length === 0
          ? []
          : [{ fund, employee: paidBy('DEDUCTION'), employer: paidBy('EMPLOYER_CHARGE') }];
      }),
      earningsByAccount: byAccount('EARNING'),
      otherChargesByAccount: byAccount('EMPLOYER_CHARGE'),
    },
  });
}

export async function validateRun(
  deps: Deps,
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  { version, net }: BodyOf<typeof api.payrollRuns.validate>,
): Promise<Run> {
  const { audit, fiscal } = deps;
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  const v = await audit.begin(tx, scope);
  const row = await openRun(tx, scope, id, version);
  const month = periodOfRun(row);
  const stored = await tx.payslip.findMany({
    where: { tenantId, dossierId, runId: id },
    include: withLines,
  });
  const ruleset = await rulesetFor(deps, tx, row);
  // Read once: a statement closed meanwhile must not be marked paid without being paid.
  const due = row.correctsId ? [] : await commissionsDue(deps, tx, scope, month);
  const computed = await slipsFor(tx, scope, month, ruleset, row.correctsId !== null, due);
  if (
    ruleset.id !== row.rulesetId ||
    !exact(row.totalNet).eq(D(net)) ||
    !isCurrent(stored, computed)
  ) {
    throw new AppError('payroll.total_changed', {
      params: { net: runTotals(computed).totalNet },
    });
  }
  const blocking = [
    ...issuesOf(stored),
    ...(row.correctsId ? [] : await withoutContract(tx, scope, month)),
  ].filter((i) => i.severity === 'BLOCKING');
  if (blocking.length > 0) {
    throw new AppError('payroll.run_blocked', { params: { count: blocking.length } });
  }

  const stamp = await audit.append(tx, v, {
    type: 'PAYROLL_RUN',
    id,
    documentNumber: null,
    payload: await payloadToValidate(tx, id, { validatedById: v.userId, validatedAt: v.now }),
  });
  await tx.payrollRun.updateMany({
    where: { tenantId, dossierId, id },
    data: {
      status: 'VALIDATED',
      validatedById: v.userId,
      validatedAt: stamp.occurredAt,
      chainId: stamp.chainId,
      sequenceNo: stamp.sequenceNo,
      prevHash: stamp.prevHash,
      recordHash: stamp.recordHash,
      version: { increment: 1 },
    },
  });
  const slips = stored.map(figuresFrom);
  const base = sum(slips.map((s) => s.figures.irgBase));
  const tax = sum(slips.map((s) => s.figures.irgAmount));
  if (!base.isZero() || !tax.isZero()) {
    await fiscal.recordTax(tx, v, [
      {
        kind: 'IRG_WITHHELD',
        source: 'PAYROLL_RUN',
        sourceId: id,
        sourceLineKey: 'IRG',
        rulesetId: ruleset.id,
        tvaCode: null,
        rate: null,
        baseHt: toAmount(base),
        taxAmount: toAmount(tax),
        taxPointDate: lastDay(month),
        document: null,
        partner: null,
      },
    ]);
  }
  if (deps.commissions && due.length > 0) {
    const paying = new Set(computed.filter((s) => s.paysCommissions).map((s) => s.employeeId));
    const statementIds = due
      .filter(({ employeeId }) => paying.has(employeeId))
      .map(({ statementId }) => statementId);
    if (statementIds.length > 0) {
      await deps.commissions.markPaid(tx, v, { runId: id, statementIds });
    }
  }
  await announce(tx, scope, { id, month, runNo: row.runNo, correctsId: row.correctsId }, slips);
  await journal(tx, ctx, 'validated', id, month, stored.length);
  return readRun(deps, tx, scope, id);
}

// Transfers ----------------------------------------------------------------------------

async function transfers(tx: TenantTx, scope: Scope, id: string) {
  const { tenantId, dossierId } = scope;
  const run = found(
    await tx.payrollRun.findFirst({
      where: { tenantId, dossierId, id },
      include: { payslips: true },
    }),
  );
  if (run.status !== 'VALIDATED') throw new AppError('resource.invalid_state');
  const issues: Issue[] = [];
  const rows = run.payslips
    .map((slip) => ({ slip, identity: identityFrom(slip), net: exact(slip.netPay) }))
    .sort((a, b) => (a.identity.name ?? '').localeCompare(b.identity.name ?? '', 'fr'))
    .flatMap(({ slip, identity, net }) => {
      if (net.isZero()) return [];
      const about = { employeeId: slip.employeeId, employeeName: identity.name ?? null };
      // Money to get back is agreed with the person. It is never a bank transfer.
      if (net.isNeg()) {
        issues.push({
          severity: 'WARNING',
          code: 'net_to_recover',
          ...about,
          params: { amount: toAmount(net.neg()) },
        });
        return [];
      }
      if (!identity.account) {
        issues.push({ severity: 'WARNING', code: 'no_account', ...about });
        return [];
      }
      return [{ identity, net }];
    });
  return { month: periodOfRun(run), runNo: run.runNo, rows, issues };
}

export const readTransfers = ({ db }: Deps, ctx: TenantContext, id: string) =>
  db.withTenant(ctx, async (tx) => {
    const { rows, issues } = await transfers(tx, inDossier(ctx), id);
    return { total: toAmount(sum(rows.map((r) => r.net))), count: rows.length, issues };
  });

/** A RIB as banks print it. The spaces also stop a spreadsheet from rounding 20 digits. */
const printedAccount = (account: string) =>
  account.replace(/^(\d{3})(\d{5})(\d{10})(\d{2})$/, '$1 $2 $3 $4');

export const answer = ({ name, mimeType, text }: TextFile): FileAnswer => ({
  name,
  mimeType,
  bytes: Buffer.from(text, 'utf8'),
});

export const transferFile = ({ db }: Deps, ctx: TenantContext, id: string): Promise<FileAnswer> =>
  db.withTenant(ctx, async (tx) => {
    const { month, runNo, rows } = await transfers(tx, inDossier(ctx), id);
    return answer(
      csv(`virements-${month}${runNo > 1 ? `-${runNo}` : ''}.csv`, [
        ['Code', 'Nom et prénom', 'Banque', 'RIB ou CCP', 'Montant DA', 'Motif'],
        ...rows.map(({ identity, net }) => [
          identity.code ?? '',
          identity.name ?? '',
          identity.bank_name ?? '',
          printedAccount(identity.account ?? ''),
          money(net),
          `Salaire ${month}`,
        ]),
      ]),
    );
  });
