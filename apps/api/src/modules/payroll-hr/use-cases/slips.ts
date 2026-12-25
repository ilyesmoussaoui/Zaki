import { D, Decimal, toAmount, ZERO, type LegalRuleset } from '@zaki/fiscal-engine';
import type { Prisma } from '../../../platform/database/index.js';
import {
  exact,
  exactOrNull,
  fromDb,
  fromDbOrNull,
  fullName,
  fullNameAr,
  toDb,
} from '../convert.js';
import { advancesDue } from '../domain/advances.js';
import { firstDay, fullYears, lastDay, monthOf, yearOf, type Period } from '../domain/calendar.js';
import { addUp, figuresOf, NOTHING, type SlipFigures, type TaxDetail } from '../domain/figures.js';
import {
  buildSlip,
  type AdvanceDue,
  type AppliedRubrique,
  type SlipIssue,
} from '../domain/slip.js';
import { countMonth, type TimeRules } from '../domain/time.js';
import type { Scope, TenantTx } from '../ports.js';
import { recoveredAdvances } from './employees.js';
import { attendanceOf, dayRecord, staffOf, type StaffMember } from './staff.js';

/** The person as printed on the payslip, on that day. It enters the hash. */
export type SlipIdentity = Readonly<Record<string, string | null>>;
export interface ComputedSlip {
  readonly employeeId: string;
  readonly contractId: string | null;
  readonly identity: SlipIdentity;
  readonly figures: SlipFigures;
  readonly variables: Readonly<Record<string, string>>;
  readonly issues: readonly SlipIssue[];
  readonly paysCommissions: boolean;
}

const identityOf = ({ row, contract }: StaffMember): SlipIdentity => ({
  code: row.code,
  name: fullName(row),
  name_ar: fullNameAr(row),
  job_title: row.jobTitle,
  department: row.department,
  classification: contract?.classification ?? null,
  social_security_no: row.socialSecurityNo,
  hired_on: fromDb(row.hiredOn),
  marital_status: row.maritalStatus,
  dependent_children: String(row.dependentChildren),
  bank_name: row.bankName,
  account: row.rib ?? row.ccpAccount,
});

const withItem = { payItem: true } as const;
type Assignment = Prisma.EmployeePayItemGetPayload<{ include: typeof withItem }>;
type Item = Assignment['payItem'];

const applied = (item: Item, own: Assignment | undefined): AppliedRubrique => ({
  payItemId: item.id,
  code: item.code,
  labelFr: item.labelFr,
  labelAr: item.labelAr,
  kind: item.kind,
  method: item.method,
  value: exactOrNull(own?.value ?? item.defaultValue),
  rate: exactOrNull(own?.rate ?? item.defaultRate),
  units: exactOrNull(own?.units ?? null),
  formula: item.formula,
  isContributory: item.isContributory,
  irgRule: item.irgRule,
  automatic: own === undefined,
  position: item.position,
});

/** Contracts below the legal minimum are allowed for these. */
const BELOW_MINIMUM = new Set(['PART_TIME', 'APPRENTICESHIP', 'CTA']);

function contractIssues({ contract, contracts, row }: StaffMember, month: Period): SlipIssue[] {
  if (!contract) return [];
  const [from, to] = [firstDay(month), lastDay(month)];
  const issues: SlipIssue[] = [];
  const startsOn = fromDb(contract.startsOn);
  if (startsOn > from && contracts.some((c) => fromDb(c.startsOn) < startsOn)) {
    issues.push({ severity: 'WARNING', code: 'contract_changed', params: { date: startsOn } });
  }
  const endsOn = fromDbOrNull(contract.endsOn);
  if (endsOn && endsOn < to && !row.leftOn) {
    issues.push({ severity: 'WARNING', code: 'contract_ended', params: { date: endsOn } });
  }
  return issues;
}

/**
 * Computes every payslip of a month from what is known today. `standing` is set for a month
 * already validated: what was taken from advances then is not taken again.
 */
export async function computeMonth(
  tx: TenantTx,
  scope: Scope,
  month: Period,
  ruleset: LegalRuleset,
  rules: TimeRules,
  standing: ReadonlyMap<string, SlipFigures> | null,
  commissions: ReadonlyMap<string, Decimal>,
): Promise<{ slips: ComputedSlip[]; withoutContract: StaffMember[] }> {
  const { tenantId, dossierId } = scope;
  const [from, to] = [firstDay(month), lastDay(month)];
  const staff = await staffOf(tx, scope, month, rules);
  const records = await attendanceOf(tx, scope, from, to);
  const common = await tx.payItem.findMany({
    where: { tenantId, dossierId, appliesToAll: true, archivedAt: null },
  });
  const assignments = new Map<string, Map<string, Assignment>>();
  for (const row of await tx.employeePayItem.findMany({
    where: {
      tenantId,
      dossierId,
      validFrom: { lte: toDb(to) },
      OR: [{ validTo: null }, { validTo: { gte: toDb(from) } }],
      payItem: { archivedAt: null },
    },
    include: withItem,
    // The latest one wins when two values of a rubrique meet in one month.
    orderBy: { validFrom: 'asc' },
  })) {
    const mine = assignments.get(row.employeeId) ?? new Map<string, Assignment>();
    assignments.set(row.employeeId, mine.set(row.payItemId, row));
  }

  const advances = new Map<string, AdvanceDue[]>();
  if (!standing) {
    const recovered = await recoveredAdvances(tx, scope, { exceptPeriod: month });
    const rows = await tx.salaryAdvance.findMany({
      where: { tenantId, dossierId, cancelledAt: null, grantedOn: { lte: toDb(to) } },
    });
    for (const { id } of staff.map((s) => s.row)) {
      const mine = rows.filter((a) => a.employeeId === id);
      const due = advancesDue(
        month,
        mine.map((a) => ({
          id: a.id,
          grantedOn: fromDb(a.grantedOn),
          amount: exact(a.amount),
          instalments: a.instalments,
          recovered: D(recovered.get(a.id) ?? '0'),
        })),
      );
      if (due.length > 0) advances.set(id, due);
    }
  }

  const slips = staff.flatMap((member): ComputedSlip[] => {
    const { row, contract, dailyHours } = member;
    if (!contract || !dailyHours) return [];
    const own = assignments.get(row.id) ?? new Map<string, Assignment>();
    const kept = (standing?.get(row.id)?.lines ?? []).flatMap((line) =>
      line.salaryAdvanceId ? [{ id: line.salaryAdvanceId, amount: line.amount }] : [],
    );
    const slip = buildSlip({
      ruleset,
      fund: row.contributionFund,
      irgCategory: row.irgReducedRegime ? 'REDUCED' : 'STANDARD',
      baseSalary: exact(contract.baseSalary),
      monthlyHours: exact(contract.monthlyHours),
      dailyHours,
      minimumApplies: !BELOW_MINIMUM.has(contract.type),
      seniorityYears: fullYears(fromDb(row.hiredOn), to),
      children: row.dependentChildren,
      time: countMonth(
        month,
        member.employment,
        dailyHours,
        rules,
        member.leaves,
        (records.get(row.id) ?? []).map(dayRecord),
      ),
      rubriques: [
        ...common.filter((item) => !own.has(item.id)).map((item) => applied(item, undefined)),
        ...[...own.values()].map((assignment) => applied(assignment.payItem, assignment)),
      ],
      commissions: commissions.get(row.id) ?? ZERO,
      advances: standing ? kept : (advances.get(row.id) ?? []),
      keepAdvances: standing !== null,
    });
    return [
      {
        employeeId: row.id,
        contractId: contract.id,
        identity: identityOf(member),
        figures: figuresOf(slip),
        variables: slip.variables,
        paysCommissions: slip.paysCommissions,
        issues: [...slip.issues, ...contractIssues(member, month)],
      },
    ];
  });
  return { slips, withoutContract: staff.filter((s) => !s.contract) };
}

// Stored payslips ----------------------------------------------------------------------

export interface Computation {
  readonly variables: Readonly<Record<string, string>>;
  readonly tax: Readonly<Record<Exclude<keyof TaxDetail, 'smoothed'>, string>> & {
    readonly smoothed: boolean;
  };
  readonly absenceHours: string;
  readonly issues: readonly SlipIssue[];
}
export const computationOf = (slip: ComputedSlip): Computation => {
  const { smoothed, ...tax } = slip.figures.tax;
  return {
    variables: slip.variables,
    tax: {
      ...(Object.fromEntries(
        Object.entries(tax).map(([key, value]) => [key, toAmount(value)]),
      ) as Record<Exclude<keyof TaxDetail, 'smoothed'>, string>),
      smoothed,
    },
    absenceHours: toAmount(slip.figures.absenceHours),
    issues: slip.issues,
  };
};

export const withLines = { payslipLines: { orderBy: { lineNo: 'asc' } } } as const;
export type StoredSlip = Prisma.PayslipGetPayload<{ include: typeof withLines }>;

export const computationFrom = (slip: { computation: Prisma.JsonValue }): Computation =>
  slip.computation as unknown as Computation;
export const identityFrom = (slip: { identity: Prisma.JsonValue }): SlipIdentity =>
  slip.identity as SlipIdentity;

export function figuresFrom(slip: StoredSlip): SlipFigures {
  const { tax, absenceHours } = computationFrom(slip);
  const { smoothed, ...steps } = tax;
  return {
    figures: {
      workedDays: exact(slip.workedDays),
      workedHours: exact(slip.workedHours),
      grossSalary: exact(slip.grossSalary),
      contributionBase: exact(slip.contributionBase),
      employeeContributions: exact(slip.employeeContributions),
      employerContributions: exact(slip.employerContributions),
      irgBase: exact(slip.irgBase),
      irgAmount: exact(slip.irgAmount),
      otherDeductions: exact(slip.otherDeductions),
      netPay: exact(slip.netPay),
    },
    lines: slip.payslipLines.map((line) => ({
      payItemId: line.payItemId,
      salaryAdvanceId: line.salaryAdvanceId,
      code: line.code,
      label: line.label,
      labelAr: line.labelAr,
      kind: line.kind,
      base: exactOrNull(line.base),
      rate: exactOrNull(line.rate),
      units: exactOrNull(line.units),
      amount: exact(line.amount),
    })),
    tax: {
      ...(Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, D(v)])) as Record<
        Exclude<keyof TaxDetail, 'smoothed'>,
        Decimal
      >),
      smoothed,
    },
    absenceHours: D(absenceHours),
  };
}

/** Each person's month as validated so far: the ordinary run and its corrections. */
export async function standingMonth(
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
  month: Period,
): Promise<Map<string, { figures: SlipFigures; commissions: Decimal; last: StoredSlip }>> {
  const rows = await tx.payslip.findMany({
    where: {
      tenantId,
      dossierId,
      run: { periodYear: yearOf(month), periodMonth: monthOf(month), status: 'VALIDATED' },
    },
    include: withLines,
    orderBy: { run: { runNo: 'asc' } },
  });
  const byEmployee = new Map<string, StoredSlip[]>();
  for (const row of rows) {
    byEmployee.set(row.employeeId, [...(byEmployee.get(row.employeeId) ?? []), row]);
  }
  return new Map(
    [...byEmployee].flatMap(([id, slips]) => {
      const [first, last] = [slips[0], slips.at(-1)];
      if (!first || !last) return [];
      // Commissions are paid once, by the ordinary run. A correction only repeats them.
      const commissions = D(computationFrom(first).variables.COMMISSIONS ?? '0');
      return [[id, { figures: addUp(slips.map(figuresFrom)), commissions, last }] as const];
    }),
  );
}
export { NOTHING };
