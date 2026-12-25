import type { api, BodyOf, FileAnswer } from '@zaki/contracts';
import {
  D,
  Decimal,
  payrollTaxes,
  ruleset as legal,
  sum,
  toAmount,
  ZERO,
} from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type Prisma } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { exact, found, fromDb, fromDbOrNull, fullName } from '../convert.js';
import {
  addDays,
  addMonths,
  lastDay,
  period,
  periodOf,
  type IsoDate,
  type Period,
} from '../domain/calendar.js';
import {
  cacobatphDas,
  cnasDas,
  fundOf,
  missingOnEmployer,
  missingOnWorker,
  type DasEmployer,
  type DasInput,
  type DasWorker,
  type Fund,
} from '../domain/das.js';
import { csv, money, slashDate, wholeDays, type TextFile } from '../domain/files.js';
import type { Deps, Scope, TenantTx } from '../ports.js';
import { readEmployer } from './payslips.js';
import { answer } from './runs.js';
import { settingsRow } from './settings.js';
import { identityFrom } from './slips.js';

type Issue = api.HrIssue;
type Declaration = z.input<typeof api.hrDeclaration>;
type MonthlyLine = api.MonthlyContributions['lines'][number];

// Reading validated payslips -----------------------------------------------------------

interface FundTotals {
  readonly period_month: number;
  readonly code: string;
  readonly kind: 'DEDUCTION' | 'EMPLOYER_CHARGE';
  readonly headcount: number;
  readonly base: string;
  readonly amount: string;
  readonly rate: string | null;
}
/** Contributions of the year by month, fund and payer. Corrections add up with their month. */
const fundTotals = (tx: TenantTx, { tenantId, dossierId }: Scope, year: number) =>
  tx.$queryRaw<FundTotals[]>`
    SELECT r.period_month, l.code, l.kind::text AS kind,
           count(DISTINCT s.employee_id)::int AS headcount,
           sum(coalesce(l.base, 0))::text AS base, sum(l.amount)::text AS amount,
           max(l.rate)::text AS rate
      FROM payslip_lines l
      JOIN payslips s ON s.tenant_id = l.tenant_id AND s.id = l.payslip_id
      JOIN payroll_runs r ON r.tenant_id = s.tenant_id AND r.id = s.run_id
     WHERE l.tenant_id = ${tenantId}::uuid AND l.dossier_id = ${dossierId}::uuid
       AND r.period_year = ${year}::int AND r.status = 'VALIDATED'
       AND l.pay_item_id IS NULL AND l.salary_advance_id IS NULL
     GROUP BY r.period_month, l.code, l.kind
     ORDER BY r.period_month, l.code, l.kind`;

interface MonthTotals {
  readonly period_month: number;
  readonly headcount: number;
  readonly gross: string;
  readonly irg: string;
}
const monthTotals = (tx: TenantTx, { tenantId, dossierId }: Scope, year: number) =>
  tx.$queryRaw<MonthTotals[]>`
    SELECT r.period_month, count(DISTINCT s.employee_id)::int AS headcount,
           sum(s.gross_salary)::text AS gross, sum(s.irg_amount)::text AS irg
      FROM payslips s
      JOIN payroll_runs r ON r.tenant_id = s.tenant_id AND r.id = s.run_id
     WHERE s.tenant_id = ${tenantId}::uuid AND s.dossier_id = ${dossierId}::uuid
       AND r.period_year = ${year}::int AND r.status = 'VALIDATED'
     GROUP BY r.period_month`;

function monthlyLines(rows: readonly FundTotals[]): MonthlyLine[] {
  const schemes = [...new Set(rows.map((r) => r.code))];
  return schemes.flatMap((scheme) => {
    const fund = fundOf(scheme);
    if (!fund) return [];
    const [employee, employer] = (['DEDUCTION', 'EMPLOYER_CHARGE'] as const).map((kind) =>
      rows.find((r) => r.code === scheme && r.kind === kind),
    );
    const either = employer ?? employee;
    if (!either) return [];
    return [
      {
        fund,
        scheme,
        headcount: either.headcount,
        base: toAmount(either.base),
        employeeRate: employee?.rate ? toAmount(employee.rate) : null,
        employerRate: employer?.rate ? toAmount(employer.rate) : null,
        employee: toAmount(employee?.amount ?? '0'),
        employer: toAmount(employer?.amount ?? '0'),
        total: toAmount(sum([employee?.amount ?? '0', employer?.amount ?? '0'])),
      },
    ];
  });
}

/** Null until the law of that day is published: a due date is never guessed. */
async function dueDays({ fiscal }: Pick<Deps, 'fiscal'>, tx: TenantTx, date: IsoDate) {
  try {
    return Number(legal.number(await fiscal.rulesetOn(tx, date), 'social_due_days').toFixed(0));
  } catch (error) {
    if (error instanceof AppError && error.code === 'fiscal.ruleset_missing') return null;
    throw error;
  }
}

export const readYear = (deps: Deps, ctx: TenantContext, year: number) => {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  return deps.db.withTenant(ctx, async (tx) => {
    const funds = await fundTotals(tx, scope, year);
    const totals = new Map((await monthTotals(tx, scope, year)).map((t) => [t.period_month, t]));
    const staff = await tx.employee.findMany({
      where: { tenantId, dossierId },
      select: { hiredOn: true, leftOn: true },
    });
    const count = (dates: readonly (Date | null)[], month: Period) =>
      dates.filter((d) => d && periodOf(fromDb(d)) === month).length;
    const due = await dueDays(deps, tx, `${year}-12-31`);
    const last =
      year === Number(ctx.fiscalDate.slice(0, 4)) ? Number(ctx.fiscalDate.slice(5, 7)) : 12;
    const months = Array.from({ length: Math.max(last, ...totals.keys(), 0) }, (_, i) => i + 1);
    const halves = [1, 2] as const;
    const halfYears = [];
    for (const half of halves) {
      const mine = [...totals.values()].filter((t) => (t.period_month <= 6 ? 1 : 2) === half);
      if (mine.length === 0) continue;
      const base = sum(mine.map((t) => t.gross));
      const latest = Math.max(...mine.map((t) => t.period_month));
      const ruleset = await deps.fiscal.rulesetOn(tx, lastDay(period(year, latest)));
      halfYears.push({
        half,
        base: toAmount(base),
        taxes: payrollTaxes(ruleset, base).map((t) => ({
          scheme: t.scheme,
          rate: toAmount(t.rate),
          amount: toAmount(t.amount),
        })),
      });
    }
    return {
      months: months.map((number) => {
        const month = period(year, number);
        const lines = monthlyLines(funds.filter((f) => f.period_month === number));
        const total = totals.get(number);
        return {
          period: month,
          validated: total !== undefined,
          dueOn: due === null ? null : addDays(lastDay(month), due),
          headcount: total?.headcount ?? 0,
          entries: count(
            staff.map((s) => s.hiredOn),
            month,
          ),
          exits: count(
            staff.map((s) => s.leftOn),
            month,
          ),
          lines,
          irg: toAmount(total?.irg ?? '0'),
          total: toAmount(sum(lines.map((l) => l.total))),
        };
      }),
      halfYears,
      produced: await listProduced(tx, scope, year),
    };
  });
};

// Files --------------------------------------------------------------------------------

const withPeople = {
  employee: { select: { lastName: true, firstName: true } },
  createdBy: { select: { fullName: true } },
  file: { select: { originalName: true } },
} as const;
const present = (
  row: Prisma.HrDeclarationGetPayload<{ include: typeof withPeople }>,
): Declaration => ({
  id: row.id,
  kind: row.kind,
  period: row.periodMonth ? period(row.periodYear, row.periodMonth) : String(row.periodYear),
  employeeName: row.employee && fullName(row.employee),
  fileName: row.file.originalName,
  createdAt: row.createdAt.toISOString(),
  createdBy: row.createdBy?.fullName ?? null,
});
const listProduced = async (tx: TenantTx, { tenantId, dossierId }: Scope, year: number) =>
  (
    await tx.hrDeclaration.findMany({
      where: { tenantId, dossierId, periodYear: year },
      include: withPeople,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
  ).map(present);

interface Production {
  readonly kind: Declaration['kind'];
  readonly year: number;
  readonly month: number | null;
  readonly employeeId: string | null;
  readonly totals: Readonly<Record<string, string>>;
  readonly files: readonly TextFile[];
}
/** Keeps what was sent to the fund, byte for byte. */
async function produce(
  { db, files }: Deps,
  ctx: TenantContext,
  build: (tx: TenantTx, scope: Scope) => Promise<Production>,
): Promise<{ items: Declaration[] }> {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  const made = await db.withTenant({ tenantId, readOnly: true }, (tx) => build(tx, scope));
  const staged = await Promise.all(
    made.files.map((file) => files.stage({ tenantId, now: ctx.now, ...answer(file) })),
  );
  return db.withTenant(ctx, async (tx) => {
    const items: Declaration[] = [];
    for (const file of staged) {
      const row = await tx.hrDeclaration.create({
        data: {
          tenantId,
          dossierId,
          kind: made.kind,
          periodYear: made.year,
          periodMonth: made.month,
          employeeId: made.employeeId,
          fileId: await files.register(tx, file, ctx.identity.userId),
          totals: made.totals,
          createdById: ctx.identity.userId,
          createdAt: ctx.now,
        },
        include: withPeople,
      });
      await recordAudit(tx, ctx, {
        action: 'payroll.declaration.exported',
        entityType: 'hr_declaration',
        entityId: row.id,
        after: { kind: made.kind, fileName: file.name },
      });
      items.push(present(row));
    }
    return { items };
  });
}

export const downloadDeclaration = (
  { db, files }: Deps,
  ctx: TenantContext,
  id: string,
): Promise<FileAnswer> => {
  const { tenantId, dossierId } = inDossier(ctx);
  return db.withTenant(ctx, async (tx) => {
    const row = found(await tx.hrDeclaration.findFirst({ where: { tenantId, dossierId, id } }));
    return files.read(tx, tenantId, row.fileId);
  });
};

/** The list that goes with the monthly payment: one line per worker, then the total. */
export const exportMonth = (
  deps: Deps,
  ctx: TenantContext,
  { month, fund }: BodyOf<typeof api.payrollDeclarations.exportMonth>,
) =>
  produce(deps, ctx, async (tx, { tenantId, dossierId }) => {
    const [year, number] = [Number(month.slice(0, 4)), Number(month.slice(5))];
    const slips = await tx.payslip.findMany({
      where: {
        tenantId,
        dossierId,
        run: { periodYear: year, periodMonth: number, status: 'VALIDATED' },
      },
      include: { payslipLines: { where: { payItemId: null, salaryAdvanceId: null } } },
    });
    interface Line {
      identity: ReturnType<typeof identityFrom>;
      days: Decimal;
      base: Decimal;
      employee: Decimal;
      employer: Decimal;
    }
    const workers = new Map<string, Line>();
    for (const slip of slips) {
      const mine = slip.payslipLines.filter((l) => fundOf(l.code) === fund);
      if (mine.length === 0) continue;
      const paidBy = (kind: string) =>
        sum(mine.filter((l) => l.kind === kind).map((l) => exact(l.amount)));
      const known = workers.get(slip.employeeId);
      workers.set(slip.employeeId, {
        identity: identityFrom(slip),
        days: exact(slip.workedDays).plus(known?.days ?? ZERO),
        base: exact(slip.contributionBase).plus(known?.base ?? ZERO),
        employee: paidBy('DEDUCTION').plus(known?.employee ?? ZERO),
        employer: paidBy('EMPLOYER_CHARGE').plus(known?.employer ?? ZERO),
      });
    }
    if (workers.size === 0) throw new AppError('payroll.nothing_to_declare');
    const rows = [...workers.values()].sort((a, b) =>
      (a.identity.name ?? '').localeCompare(b.identity.name ?? '', 'fr'),
    );
    const total = (key: 'base' | 'employee' | 'employer') => sum(rows.map((r) => r[key]));
    const [base, employee, employer] = [total('base'), total('employee'), total('employer')];
    return {
      kind: fund === 'CNAS' ? 'CNAS_MONTHLY' : 'CACOBATPH',
      year,
      month: number,
      employeeId: null,
      totals: { base: toAmount(base), due: toAmount(employee.plus(employer)) },
      files: [
        csv(`${fund.toLowerCase()}-${month}.csv`, [
          [
            'Numéro de sécurité sociale',
            'Code',
            'Nom et prénom',
            'Jours',
            'Salaire soumis',
            'Part ouvrière',
            'Part patronale',
            'Total',
          ],
          ...rows.map((r) => [
            r.identity.social_security_no ?? '',
            r.identity.code ?? '',
            r.identity.name ?? '',
            wholeDays(r.days),
            money(r.base),
            money(r.employee),
            money(r.employer),
            money(r.employee.plus(r.employer)),
          ]),
          ['', '', 'TOTAL', '', ...[base, employee, employer, employee.plus(employer)].map(money)],
        ]),
      ],
    };
  });

// DAS ----------------------------------------------------------------------------------

interface DasPerson extends DasWorker {
  readonly id: string;
  readonly code: string;
  readonly irg: Decimal;
}

async function dasOf(tx: TenantTx, scope: Scope, year: number, fund: Fund) {
  const { tenantId, dossierId } = scope;
  const slips = await tx.payslip.findMany({
    where: { tenantId, dossierId, run: { periodYear: year, status: 'VALIDATED' } },
    select: {
      employeeId: true,
      workedDays: true,
      contributionBase: true,
      irgAmount: true,
      run: { select: { periodMonth: true } },
      payslipLines: {
        where: { payItemId: null, salaryAdvanceId: null },
        select: { code: true },
      },
    },
  });
  const mine = new Map<string, (typeof slips)[number][]>();
  for (const slip of slips) {
    if (!slip.payslipLines.some((l) => fundOf(l.code) === fund)) continue;
    const known = mine.get(slip.employeeId);
    if (known) known.push(slip);
    else mine.set(slip.employeeId, [slip]);
  }
  const employees = await tx.employee.findMany({
    where: { tenantId, dossierId, id: { in: [...mine.keys()] } },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
  });
  const people = employees.map((row): DasPerson => {
    const own = mine.get(row.id) ?? [];
    return {
      ...row,
      birthDate: fromDbOrNull(row.birthDate),
      hiredOn: fromDb(row.hiredOn),
      leftOn: fromDbOrNull(row.leftOn),
      irg: sum(own.map((s) => exact(s.irgAmount))),
      quarters: [0, 1, 2, 3].map((q) => {
        const part = own.filter((s) => Math.floor((s.run.periodMonth - 1) / 3) === q);
        return {
          days: sum(part.map((s) => exact(s.workedDays))),
          amount: sum(part.map((s) => exact(s.contributionBase))),
        };
      }),
    };
  });
  const company = found(await tx.dossier.findFirst({ where: { tenantId, id: dossierId } }));
  const employer: DasEmployer = {
    cnasEmployerNumber: company.cnasEmployerNumber,
    cnasPaymentCentre: (await settingsRow(tx, scope)).cnasPaymentCentre,
    cacobatphNumber: company.cacobatphNumber,
    legalName: company.legalName,
    tradeName: company.tradeName,
    address: company.address,
  };
  const issues: Issue[] = [
    ...missingOnEmployer(employer, fund).map(({ field, severity }) => ({
      severity,
      code: 'employer_missing_field',
      employeeId: null,
      employeeName: null,
      params: { field },
    })),
    ...people.flatMap((p) => [
      ...missingOnWorker(p, fund).map(({ field, severity }) => ({
        severity,
        code: 'missing_field',
        employeeId: p.id,
        employeeName: fullName(p),
        params: { field },
      })),
      // A correction larger than the quarter cannot be written in a DAS.
      ...(p.quarters.some((q) => q.amount.isNeg() || q.days.isNeg())
        ? [
            {
              severity: 'BLOCKING' as const,
              code: 'negative_quarter',
              employeeId: p.id,
              employeeName: fullName(p),
            },
          ]
        : []),
    ]),
  ];
  return {
    employer,
    people,
    issues,
    monthsValidated: [...new Set(slips.map((s) => s.run.periodMonth))].sort((a, b) => a - b),
  };
}

const yearOfWork = (p: DasPerson) => sum(p.quarters.map((q) => q.amount));

export const readDas = (
  deps: Deps,
  ctx: TenantContext,
  { year, fund }: { year: number; fund: Fund },
): Promise<z.input<typeof api.das>> => {
  const scope = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const { people, issues, monthsValidated } = await dasOf(tx, scope, year, fund);
    const end = `${year}-12-31`;
    const due = await dueDays(deps, tx, end);
    return {
      year,
      fund,
      rows: people.map((p) => ({
        employeeId: p.id,
        code: p.code,
        name: fullName(p),
        socialSecurityNo: p.socialSecurityNo,
        quarters: p.quarters.map((q) => ({ days: toAmount(q.days), amount: toAmount(q.amount) })),
        total: toAmount(yearOfWork(p)),
        irg: toAmount(p.irg),
      })),
      total: toAmount(sum(people.map(yearOfWork))),
      headcount: people.length,
      dueOn: due === null ? null : addDays(end, due),
      monthsValidated,
      issues,
    };
  });
};

export const exportDas = (
  deps: Deps,
  ctx: TenantContext,
  { year, fund, complementary = false }: z.output<typeof api.payrollDeclarations.exportDas.body>,
) =>
  produce(deps, ctx, async (tx, scope) => {
    const { employer, people, issues } = await dasOf(tx, scope, year, fund);
    if (people.length === 0) throw new AppError('payroll.nothing_to_declare');
    const blocking = issues.filter((i) => i.severity === 'BLOCKING').length;
    if (blocking > 0) {
      throw new AppError('payroll.declaration_blocked', { params: { count: blocking } });
    }
    const input: DasInput = { year, complementary, employer, workers: people };
    return {
      kind: 'DAS',
      year,
      month: null,
      employeeId: null,
      totals: { fund, total: toAmount(sum(people.map(yearOfWork))), headcount: `${people.length}` },
      files: fund === 'CNAS' ? cnasDas(input) : [cacobatphDas(input)],
    };
  });

// ATS ----------------------------------------------------------------------------------

type AtsQuery = z.output<typeof api.payrollDeclarations.ats.query>;

async function atsOf(
  tx: TenantTx,
  scope: Scope,
  { employeeId, lastWorkedOn, resumedOn }: AtsQuery,
): Promise<z.input<typeof api.ats>> {
  const { tenantId, dossierId } = scope;
  if (resumedOn && resumedOn <= lastWorkedOn) {
    throw new AppError('request.invalid', {
      fields: [{ path: 'resumedOn', code: 'before_start' }],
    });
  }
  const row = found(
    await tx.employee.findFirst({ where: { tenantId, dossierId, id: employeeId } }),
  );
  const last = addMonths(periodOf(lastWorkedOn), -1);
  const wanted = Array.from({ length: 12 }, (_, i) => addMonths(last, i - 11));
  const slips = await tx.payslip.findMany({
    where: {
      tenantId,
      dossierId,
      employeeId,
      run: {
        status: 'VALIDATED',
        periodYear: {
          in: [...new Set(wanted.map((p) => Number(p.slice(0, 4))))],
        },
      },
    },
    include: {
      run: true,
      payslipLines: { where: { payItemId: null, kind: 'DEDUCTION', code: 'CNAS' } },
    },
  });
  const hiredOn = fromDb(row.hiredOn);
  const months = wanted
    .filter((p) => lastDay(p) >= hiredOn)
    .map((p) => {
      const mine = slips.filter((s) => period(s.run.periodYear, s.run.periodMonth) === p);
      return {
        period: p,
        days: sum(mine.map((s) => exact(s.workedDays))),
        hours: sum(mine.map((s) => exact(s.workedHours))),
        base: sum(mine.map((s) => exact(s.contributionBase))),
        employeeShare: sum(mine.flatMap((s) => s.payslipLines.map((l) => exact(l.amount)))),
        missing: mine.length === 0,
      };
    });
  const text = (m: Omit<(typeof months)[number], 'period' | 'missing'>) => ({
    days: toAmount(m.days),
    hours: toAmount(m.hours),
    base: toAmount(m.base),
    employeeShare: toAmount(m.employeeShare),
  });
  const about = { employeeId, employeeName: fullName(row) };
  const employer = await readEmployer(tx, scope);
  const missing = months.filter((m) => m.missing);
  return {
    employee: {
      id: row.id,
      code: row.code,
      lastName: row.lastName,
      firstName: row.firstName,
      jobTitle: row.jobTitle,
      hiredOn,
    },
    birthDate: fromDbOrNull(row.birthDate),
    socialSecurityNo: row.socialSecurityNo,
    employer,
    lastWorkedOn,
    resumedOn: resumedOn ?? null,
    months: months.map((m) => ({ period: m.period, missing: m.missing, ...text(m) })),
    totals: text({
      days: sum(months.map((m) => m.days)),
      hours: sum(months.map((m) => m.hours)),
      base: sum(months.map((m) => m.base)),
      employeeShare: sum(months.map((m) => m.employeeShare)),
    }),
    issues: [
      ...(employer.cnasEmployerNumber
        ? []
        : [
            {
              severity: 'BLOCKING' as const,
              code: 'employer_missing_field',
              employeeId: null,
              employeeName: null,
              params: { field: 'cnasEmployerNumber' },
            },
          ]),
      ...(row.socialSecurityNo
        ? []
        : [
            {
              severity: 'BLOCKING' as const,
              code: 'missing_field',
              ...about,
              params: { field: 'socialSecurityNo' },
            },
          ]),
      ...(missing.length === 0
        ? []
        : [
            {
              severity: 'WARNING' as const,
              code: 'month_missing',
              ...about,
              params: { months: missing.map((m) => m.period).join(', ') },
            },
          ]),
    ],
  };
}

export const readAts = ({ db }: Deps, ctx: TenantContext, query: AtsQuery) =>
  db.withTenant(ctx, (tx) => atsOf(tx, inDossier(ctx), query));

export const exportAts = (
  deps: Deps,
  ctx: TenantContext,
  body: BodyOf<typeof api.payrollDeclarations.exportAts>,
) =>
  produce(deps, ctx, async (tx, scope) => {
    const ats = await atsOf(tx, scope, body);
    if (ats.months.every((m) => m.missing)) throw new AppError('payroll.nothing_to_declare');
    const blocking = ats.issues.filter((i) => i.severity === 'BLOCKING').length;
    if (blocking > 0) {
      throw new AppError('payroll.declaration_blocked', { params: { count: blocking } });
    }
    const amounts = (m: typeof ats.totals) => [
      wholeDays(D(m.days)),
      D(m.hours).toDecimalPlaces(2).toFixed(2),
      money(D(m.base)),
      money(D(m.employeeShare)),
    ];
    const [year, month] = [
      Number(body.lastWorkedOn.slice(0, 4)),
      Number(body.lastWorkedOn.slice(5, 7)),
    ];
    return {
      kind: 'ATS',
      year,
      month,
      employeeId: ats.employee.id,
      totals: { base: ats.totals.base, employeeShare: ats.totals.employeeShare },
      files: [
        csv(`ats-${ats.employee.code}-${ats.lastWorkedOn}.csv`, [
          ['Attestation de travail et de salaire'],
          ['Employeur', ats.employer.legalName],
          ['Numéro employeur CNAS', ats.employer.cnasEmployerNumber ?? ''],
          ['Adresse', ats.employer.address],
          ['Assuré', `${ats.employee.lastName} ${ats.employee.firstName}`],
          ['Numéro de sécurité sociale', ats.socialSecurityNo ?? ''],
          ['Date de naissance', slashDate(ats.birthDate)],
          ['Emploi', ats.employee.jobTitle ?? ''],
          ['Date de recrutement', slashDate(ats.employee.hiredOn)],
          ['Dernier jour de travail', slashDate(ats.lastWorkedOn)],
          ['Reprise du travail', ats.resumedOn ? slashDate(ats.resumedOn) : 'N’a pas repris'],
          [],
          ['Mois', 'Jours', 'Heures', 'Salaire soumis à cotisation', 'Part ouvrière'],
          ...ats.months.map((m) => [m.period, ...amounts(m)]),
          ['TOTAL', ...amounts(ats.totals)],
        ]),
      ],
    };
  });
