import type { api, BodyOf } from '@zaki/contracts';
import { z } from 'zod';
import { D, ruleset as legal, sum, toAmount } from '@zaki/fiscal-engine';
import { recordAudit, type Prisma } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  amount,
  amountOrNull,
  exact,
  found,
  fromDb,
  fromDbOrNull,
  invalid,
  sent,
  toDb,
  toDbOrNull,
  updated,
} from '../convert.js';
import { addDays, addMonths, firstDay, periodOf } from '../domain/calendar.js';
import { missingOnWorker } from '../domain/das.js';
import { leaveBalance } from '../domain/leave.js';
import type { Deps, Scope, TenantTx } from '../ports.js';

type Employee = api.Employee;
type Summary = api.EmployeeSummary;
type Row = NonNullable<Awaited<ReturnType<TenantTx['employee']['findFirst']>>>;
type Contract = NonNullable<Awaited<ReturnType<TenantTx['employmentContract']['findFirst']>>>;

/** Salaries, bank accounts and amounts are only for those who may see them. */
const seesSalaries = (ctx: TenantContext) => ctx.can('payroll.salary.read');

const missingOf = (row: Row): string[] =>
  missingOnWorker(
    { ...row, birthDate: fromDbOrNull(row.birthDate), hiredOn: '', leftOn: null },
    row.contributionFund,
  ).map((m) => m.field);

/** The contract in force on a date, else the last one before it, else the first to come. */
export function contractOn<C extends { readonly startsOn: Date }>(
  contracts: readonly C[],
  date: string,
): C | null {
  const sorted = [...contracts].sort((a, b) => a.startsOn.getTime() - b.startsOn.getTime());
  return sorted.filter((c) => fromDb(c.startsOn) <= date).at(-1) ?? sorted[0] ?? null;
}

const summary = (
  row: Row,
  contracts: readonly Contract[],
  today: string,
  salaries: boolean,
): Summary => {
  const contract = contractOn(contracts, today);
  return {
    id: row.id,
    code: row.code,
    lastName: row.lastName,
    firstName: row.firstName,
    lastNameAr: row.lastNameAr,
    firstNameAr: row.firstNameAr,
    jobTitle: row.jobTitle,
    department: row.department,
    contributionFund: row.contributionFund,
    contractType: contract?.type ?? null,
    hiredOn: fromDb(row.hiredOn),
    leftOn: fromDbOrNull(row.leftOn),
    contractEndsOn: fromDbOrNull(contract?.endsOn ?? null),
    baseSalary: salaries && contract ? amount(contract.baseSalary) : null,
    missing: missingOf(row),
  };
};

const cursorKey = z.tuple([z.string(), z.string(), z.uuid()]);

export const listEmployees = (
  { db }: Deps,
  ctx: TenantContext,
  { cursor, limit, q, status }: z.output<typeof api.employees.list.query>,
) => {
  const { tenantId, dossierId } = inDossier(ctx);
  const today = toDb(ctx.fiscalDate);
  const present: Prisma.EmployeeWhereInput = { OR: [{ leftOn: null }, { leftOn: { gte: today } }] };
  const left: Prisma.EmployeeWhereInput = { leftOn: { lt: today } };
  const words = (q ?? '').split(/\s+/).filter(Boolean);
  const mine = { tenantId, dossierId };
  return db.withTenant(ctx, async (tx) => {
    const after = cursor ? decodeCursor(cursorKey, cursor) : null;
    const rows = await tx.employee.findMany({
      where: {
        ...mine,
        AND: [
          status === 'PRESENT' ? present : status === 'LEFT' ? left : {},
          ...words.map((word) => {
            const contains = { contains: word, mode: 'insensitive' as const };
            return {
              OR: [
                { lastName: contains },
                { firstName: contains },
                { lastNameAr: contains },
                { firstNameAr: contains },
                { code: contains },
                { jobTitle: contains },
                { department: contains },
              ],
            };
          }),
          after
            ? {
                OR: [
                  { lastName: { gt: after[0] } },
                  { lastName: after[0], firstName: { gt: after[1] } },
                  { lastName: after[0], firstName: after[1], id: { gt: after[2] } },
                ],
              }
            : {},
        ],
      },
      include: { employmentContracts: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = rows.length > limit ? page.at(-1) : undefined;
    return {
      items: page.map((row) =>
        summary(row, row.employmentContracts, ctx.fiscalDate, seesSalaries(ctx)),
      ),
      nextCursor: last ? encodeCursor([last.lastName, last.firstName, last.id]) : null,
      present: await tx.employee.count({ where: { ...mine, ...present } }),
      left: await tx.employee.count({ where: { ...mine, ...left } }),
    };
  });
};

/** What validated payslips have already taken from each advance. */
export async function recoveredAdvances(
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
  where: { readonly employeeIds?: readonly string[]; readonly exceptPeriod?: string } = {},
): Promise<Map<string, string>> {
  const lines = await tx.payslipLine.findMany({
    where: {
      tenantId,
      dossierId,
      salaryAdvanceId: { not: null },
      payslip: {
        ...(where.employeeIds ? { employeeId: { in: [...where.employeeIds] } } : {}),
        run: { status: 'VALIDATED' },
      },
    },
    select: {
      salaryAdvanceId: true,
      amount: true,
      payslip: { select: { run: { select: { periodYear: true, periodMonth: true } } } },
    },
  });
  const totals = new Map<string, string>();
  for (const { salaryAdvanceId: id, amount: taken, payslip } of lines) {
    const { periodYear, periodMonth } = payslip.run;
    const period = `${periodYear}-${String(periodMonth).padStart(2, '0')}`;
    if (!id || period === where.exceptPeriod) continue;
    totals.set(id, toAmount(D(totals.get(id) ?? '0').plus(taken.toFixed())));
  }
  return totals;
}

export async function readLeaveBalance(
  deps: Pick<Deps, 'fiscal'>,
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
  employee: { id: string; hiredOn: Date; leftOn: Date | null },
  asOf: string,
): Promise<Employee['leaveBalance']> {
  let ruleset;
  try {
    ruleset = await deps.fiscal.rulesetOn(tx, asOf);
  } catch (error) {
    // The file of an employee stays readable while the law of the year is being published.
    if (error instanceof AppError && error.code === 'fiscal.ruleset_missing') return null;
    throw error;
  }
  const annual = await tx.leaveRequest.findMany({
    where: { tenantId, dossierId, employeeId: employee.id, kind: 'ANNUAL', status: 'APPROVED' },
    select: { startsOn: true, endsOn: true },
  });
  const balance = leaveBalance(
    asOf,
    fromDb(employee.hiredOn),
    fromDbOrNull(employee.leftOn),
    legal.number(ruleset, 'annual_leave_days_per_month'),
    annual.map((l) => ({ from: fromDb(l.startsOn), to: fromDb(l.endsOn) })),
  );
  return {
    from: balance.from,
    to: balance.to,
    earned: toAmount(balance.earned),
    taken: toAmount(balance.taken),
    left: toAmount(balance.left),
  };
}

export async function readEmployee(
  deps: Pick<Deps, 'fiscal'>,
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
): Promise<Employee> {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  const row = found(
    await tx.employee.findFirst({
      where: { tenantId, dossierId, id },
      include: {
        employmentContracts: { orderBy: { startsOn: 'desc' } },
        employeePayItems: { include: { payItem: true }, orderBy: { validFrom: 'desc' } },
        salaryAdvances: { orderBy: { grantedOn: 'desc' } },
      },
    }),
  );
  const salaries = seesSalaries(ctx);
  const recovered = await recoveredAdvances(tx, scope, { employeeIds: [id] });
  return {
    ...summary(row, row.employmentContracts, ctx.fiscalDate, salaries),
    birthDate: fromDbOrNull(row.birthDate),
    birthDatePresumed: row.birthDatePresumed,
    birthPlace: row.birthPlace,
    sex: row.sex === 'M' || row.sex === 'F' ? row.sex : null,
    nationalityCode: row.nationalityCode,
    nationalId: row.nationalId,
    birthCertificateNo: row.birthCertificateNo,
    fatherFirstName: row.fatherFirstName,
    motherLastName: row.motherLastName,
    motherFirstName: row.motherFirstName,
    socialSecurityNo: row.socialSecurityNo,
    maritalStatus: row.maritalStatus,
    dependentChildren: row.dependentChildren,
    address: row.address,
    city: row.city,
    postalCode: row.postalCode,
    phone: row.phone,
    email: row.email,
    bankName: row.bankName,
    rib: salaries ? row.rib : null,
    ccpAccount: salaries ? row.ccpAccount : null,
    irgReducedRegime: row.irgReducedRegime,
    biometricId: row.biometricId,
    leaveReason: row.leaveReason,
    contracts: row.employmentContracts.map((c) => ({
      id: c.id,
      type: c.type,
      startsOn: fromDb(c.startsOn),
      endsOn: fromDbOrNull(c.endsOn),
      trialEndsOn: fromDbOrNull(c.trialEndsOn),
      baseSalary: salaries ? amount(c.baseSalary) : null,
      monthlyHours: amount(c.monthlyHours),
      classification: c.classification,
    })),
    rubriques: salaries
      ? row.employeePayItems.map((r) => ({
          id: r.id,
          payItemId: r.payItemId,
          code: r.payItem.code,
          labelFr: r.payItem.labelFr,
          labelAr: r.payItem.labelAr,
          value: amountOrNull(r.value),
          rate: amountOrNull(r.rate),
          units: amountOrNull(r.units),
          validFrom: fromDb(r.validFrom),
          validTo: fromDbOrNull(r.validTo),
        }))
      : [],
    advances: salaries
      ? row.salaryAdvances.map((a) => {
          const taken = recovered.get(a.id) ?? '0.0000';
          return {
            id: a.id,
            employeeId: id,
            grantedOn: fromDb(a.grantedOn),
            amount: amount(a.amount),
            instalments: a.instalments,
            recovered: taken,
            remaining: a.cancelledAt ? '0.0000' : toAmount(exact(a.amount).minus(taken)),
            note: a.note,
            cancelledAt: a.cancelledAt?.toISOString() ?? null,
          };
        })
      : [],
    leaveBalance: await readLeaveBalance(deps, tx, scope, row, ctx.fiscalDate),
    version: row.version,
  };
}

type Identity = Omit<BodyOf<typeof api.employees.update>, 'version'>;
type Identified = { readonly [K in keyof Identity]?: Identity[K] | undefined };

const columns = ({ birthDate, hiredOn, ...rest }: Identified) =>
  sent({
    ...rest,
    birthDate: birthDate === undefined ? undefined : toDbOrNull(birthDate),
    hiredOn: hiredOn === undefined ? undefined : toDb(hiredOn),
  });

async function nextCode(tx: TenantTx, { tenantId, dossierId }: Scope): Promise<string> {
  const rows = await tx.employee.findMany({
    where: { tenantId, dossierId, code: { startsWith: 'E' } },
    select: { code: true },
  });
  const numbers = rows.flatMap(({ code }) =>
    /^E\d{1,8}$/.test(code) ? [Number(code.slice(1))] : [],
  );
  return `E${String(Math.max(0, ...numbers) + 1).padStart(4, '0')}`;
}

type ContractInput = BodyOf<typeof api.employees.addContract>;
const contractRow = ({ startsOn, endsOn, trialEndsOn, monthlyHours, ...c }: ContractInput) => {
  if (endsOn && endsOn < startsOn) throw invalid('endsOn', 'before_start');
  // A fixed-term contract without an end is one without a limit (law 90-11, art. 11 and 12).
  if (!endsOn && (c.type === 'CDD' || c.type === 'APPRENTICESHIP')) {
    throw invalid('endsOn', 'required');
  }
  if (trialEndsOn && trialEndsOn < startsOn) throw invalid('trialEndsOn', 'before_start');
  return {
    type: c.type,
    baseSalary: c.baseSalary,
    classification: c.classification ?? null,
    startsOn: toDb(startsOn),
    endsOn: toDbOrNull(endsOn),
    trialEndsOn: toDbOrNull(trialEndsOn),
    ...(monthlyHours === undefined ? {} : { monthlyHours }),
  };
};

/** The journal says who changed which fields, never the values: they are personal data. */
const journal = (
  tx: TenantTx,
  ctx: TenantContext,
  action: string,
  id: string,
  after: Prisma.InputJsonObject = {},
  reason: string | null = null,
) =>
  recordAudit(tx, ctx, {
    action: `payroll.employee.${action}`,
    entityType: 'employee',
    entityId: id,
    after,
    reason,
  });

export async function createEmployee(
  deps: Deps,
  tx: TenantTx,
  ctx: TenantContext,
  { contract, code, ...identity }: BodyOf<typeof api.employees.create>,
): Promise<Employee> {
  const scope = inDossier(ctx);
  if (contract.startsOn < identity.hiredOn) throw invalid('contract.startsOn', 'before_hiring');
  const { tenantId, dossierId } = scope;
  const number = code ?? (await nextCode(tx, scope));
  const { id } = await tx.employee.create({
    data: { ...columns(identity), tenantId, dossierId, code: number } as Parameters<
      TenantTx['employee']['create']
    >[0]['data'],
  });
  await tx.employmentContract.create({
    data: { ...contractRow(contract), tenantId, dossierId, employeeId: id },
  });
  await journal(tx, ctx, 'created', id, { code: number });
  return readEmployee(deps, tx, ctx, id);
}

export const updateEmployee = (
  deps: Deps,
  ctx: TenantContext,
  id: string,
  { version, ...changes }: BodyOf<typeof api.employees.update>,
): Promise<Employee> => {
  const { tenantId, dossierId } = inDossier(ctx);
  // Changing where the pay goes needs the right to see it.
  if ((changes.rib !== undefined || changes.ccpAccount !== undefined) && !seesSalaries(ctx)) {
    throw new AppError('auth.forbidden');
  }
  return deps.db.withTenant(ctx, async (tx) => {
    found(await tx.employee.findFirst({ where: { tenantId, dossierId, id } }));
    updated(
      await tx.employee.updateMany({
        where: { tenantId, dossierId, id, version },
        data: { ...columns(changes), version: { increment: 1 } } as Parameters<
          TenantTx['employee']['updateMany']
        >[0]['data'],
      }),
    );
    await journal(tx, ctx, 'updated', id, { fields: Object.keys(changes) });
    return readEmployee(deps, tx, ctx, id);
  });
};

/** End of the employment. What was planned after that day ends with it. */
export const leaveCompany = (
  deps: Deps,
  ctx: TenantContext,
  id: string,
  { leftOn, reason, version }: BodyOf<typeof api.employees.leave>,
): Promise<Employee> => {
  const { tenantId, dossierId } = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const row = found(await tx.employee.findFirst({ where: { tenantId, dossierId, id } }));
    if (leftOn < fromDb(row.hiredOn)) throw invalid('leftOn', 'before_hiring');
    updated(
      await tx.employee.updateMany({
        where: { tenantId, dossierId, id, version },
        data: { leftOn: toDb(leftOn), leaveReason: reason, version: { increment: 1 } },
      }),
    );
    const mine = { tenantId, dossierId, employeeId: id };
    const last = toDb(leftOn);
    await tx.employmentContract.updateMany({
      where: {
        ...mine,
        startsOn: { lte: last },
        OR: [{ endsOn: null }, { endsOn: { gt: last } }],
      },
      data: { endsOn: last },
    });
    await tx.employeePayItem.updateMany({
      where: { ...mine, validFrom: { lte: last }, validTo: null },
      data: { validTo: last },
    });
    await journal(tx, ctx, 'left', id, { leftOn }, reason);
    return readEmployee(deps, tx, ctx, id);
  });
};

const existing = async (tx: TenantTx, { tenantId, dossierId }: Scope, id: string) =>
  found(await tx.employee.findFirst({ where: { tenantId, dossierId, id } }));

export async function addContract(
  deps: Deps,
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  input: ContractInput,
): Promise<Employee> {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  const row = await existing(tx, scope, id);
  if (row.leftOn && input.startsOn > fromDb(row.leftOn)) throw invalid('startsOn', 'after_leaving');
  const contracts = await tx.employmentContract.findMany({
    where: { tenantId, dossierId, employeeId: id },
  });
  const latest = contractOn(contracts, '9999-12-31');
  if (latest && input.startsOn <= fromDb(latest.startsOn)) {
    throw invalid('startsOn', 'before_current_contract');
  }
  const eve = addDays(input.startsOn, -1);
  if (latest && (!latest.endsOn || fromDb(latest.endsOn) > eve)) {
    await tx.employmentContract.updateMany({
      where: { tenantId, dossierId, id: latest.id },
      data: { endsOn: toDb(eve) },
    });
  }
  await tx.employmentContract.create({
    data: { ...contractRow(input), tenantId, dossierId, employeeId: id },
  });
  await journal(tx, ctx, 'contract_added', id, { type: input.type, startsOn: input.startsOn });
  return readEmployee(deps, tx, ctx, id);
}

export async function assignRubrique(
  deps: Deps,
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  input: BodyOf<typeof api.employees.assignRubrique>,
): Promise<Employee> {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  await existing(tx, scope, id);
  const { payItemId, validFrom, validTo = null } = input;
  if (validTo && validTo < validFrom) throw invalid('validTo', 'before_start');
  const item = await tx.payItem.findFirst({
    where: { tenantId, dossierId, id: payItemId, archivedAt: null },
  });
  if (!item) throw invalid('payItemId', 'unknown');
  const mine = { tenantId, dossierId, employeeId: id, payItemId };
  // A new lasting value replaces the one before. An amount paid once only covers its month.
  if (validTo === null) {
    await tx.employeePayItem.updateMany({
      where: { ...mine, validFrom: { lt: toDb(validFrom) }, validTo: null },
      data: { validTo: toDb(addDays(validFrom, -1)) },
    });
  }
  await tx.employeePayItem.create({
    data: {
      ...mine,
      value: input.value ?? null,
      rate: input.rate ?? null,
      units: input.units ?? null,
      validFrom: toDb(validFrom),
      validTo: toDbOrNull(validTo),
    },
  });
  await journal(tx, ctx, 'rubrique_assigned', id, { rubrique: item.code, validFrom, validTo });
  return readEmployee(deps, tx, ctx, id);
}

export const endRubrique = (
  deps: Deps,
  ctx: TenantContext,
  id: string,
  rubriqueId: string,
  validTo: string | null,
): Promise<Employee> => {
  const { tenantId, dossierId } = inDossier(ctx);
  const where = { tenantId, dossierId, employeeId: id, id: rubriqueId };
  return deps.db.withTenant(ctx, async (tx) => {
    const row = found(await tx.employeePayItem.findFirst({ where, include: { payItem: true } }));
    if (validTo === null) await tx.employeePayItem.deleteMany({ where });
    else {
      if (validTo < fromDb(row.validFrom)) throw invalid('validTo', 'before_start');
      await tx.employeePayItem.updateMany({ where, data: { validTo: toDb(validTo) } });
    }
    await journal(tx, ctx, validTo ? 'rubrique_ended' : 'rubrique_removed', id, {
      rubrique: row.payItem.code,
      validTo,
    });
    return readEmployee(deps, tx, ctx, id);
  });
};

export async function grantAdvance(
  deps: Deps,
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  { grantedOn, amount: granted, instalments, note }: BodyOf<typeof api.employees.grantAdvance>,
): Promise<Employee> {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  const row = await existing(tx, scope, id);
  if (grantedOn < fromDb(row.hiredOn)) throw invalid('grantedOn', 'before_hiring');
  // A date far ahead is a typing error: the money would never be recovered.
  if (grantedOn >= firstDay(addMonths(periodOf(ctx.fiscalDate), 2))) {
    throw invalid('grantedOn', 'in_future');
  }
  const advance = await tx.salaryAdvance.create({
    data: {
      tenantId,
      dossierId,
      employeeId: id,
      grantedOn: toDb(grantedOn),
      amount: granted,
      instalments,
      note: note ?? null,
    },
  });
  await journal(tx, ctx, 'advance_granted', id, { advanceId: advance.id, grantedOn, instalments });
  return readEmployee(deps, tx, ctx, id);
}

export const cancelAdvance = (
  deps: Deps,
  ctx: TenantContext,
  id: string,
  advanceId: string,
): Promise<Employee> => {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  return deps.db.withTenant(ctx, async (tx) => {
    const where = { tenantId, dossierId, employeeId: id, id: advanceId };
    const row = found(await tx.salaryAdvance.findFirst({ where }));
    if (row.cancelledAt) return readEmployee(deps, tx, ctx, id);
    const taken = (await recoveredAdvances(tx, scope, { employeeIds: [id] })).get(advanceId);
    if (taken && !sum([taken]).isZero()) throw new AppError('payroll.advance_started');
    await tx.salaryAdvance.updateMany({ where, data: { cancelledAt: ctx.now } });
    await journal(tx, ctx, 'advance_cancelled', id, { advanceId });
    return readEmployee(deps, tx, ctx, id);
  });
};
