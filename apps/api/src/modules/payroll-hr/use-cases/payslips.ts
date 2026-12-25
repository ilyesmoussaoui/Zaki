import type { api } from '@zaki/contracts';
import { sum, toAmount } from '@zaki/fiscal-engine';
import { inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { amount, amountOrNull, exact, found, fromDb } from '../convert.js';
import { lastDay, period } from '../domain/calendar.js';
import type { Deps, Scope, TenantTx } from '../ports.js';
import { readLeaveBalance } from './employees.js';
import { computationFrom, identityFrom, withLines } from './slips.js';

export async function readEmployer(
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
): Promise<api.Payslip['employer']> {
  const { legalName, legalNameAr, address, nif, cnasEmployerNumber } = found(
    await tx.dossier.findFirst({ where: { tenantId, id: dossierId } }),
  );
  return { legalName, legalNameAr, address, nif, cnasEmployerNumber };
}

const MARITAL = ['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED'] as const;

export const readPayslip = (deps: Deps, ctx: TenantContext, id: string): Promise<api.Payslip> => {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  return deps.db.withTenant(ctx, async (tx) => {
    const slip = found(
      await tx.payslip.findFirst({
        where: { tenantId, dossierId, id },
        include: { ...withLines, run: { include: { ruleset: true } }, employee: true },
      }),
    );
    const { run } = slip;
    const month = period(run.periodYear, run.periodMonth);
    const identity = identityFrom(slip);
    const { tax, absenceHours } = computationFrom(slip);
    const validated = await tx.payslip.findMany({
      where: {
        tenantId,
        dossierId,
        employeeId: slip.employeeId,
        id: { not: id },
        run: {
          periodYear: run.periodYear,
          periodMonth: { lte: run.periodMonth },
          status: 'VALIDATED',
        },
      },
      select: { grossSalary: true, irgAmount: true, netPay: true },
    });
    const year = [...validated, slip];
    return {
      id: slip.id,
      runId: run.id,
      period: month,
      status: run.status,
      isCorrection: run.correctsId !== null,
      employer: await readEmployer(tx, scope),
      employee: {
        id: slip.employeeId,
        code: identity.code ?? '',
        name: identity.name ?? '',
        nameAr: identity.name_ar ?? null,
        jobTitle: identity.job_title ?? null,
        department: identity.department ?? null,
        classification: identity.classification ?? null,
        socialSecurityNo: identity.social_security_no ?? null,
        hiredOn: identity.hired_on ?? fromDb(slip.employee.hiredOn),
        maritalStatus: MARITAL.find((m) => m === identity.marital_status) ?? null,
        dependentChildren: Number(identity.dependent_children ?? 0),
        bankName: identity.bank_name ?? null,
        account: identity.account ?? null,
      },
      workedDays: amount(slip.workedDays),
      workedHours: amount(slip.workedHours),
      absenceHours,
      lines: slip.payslipLines.map((line) => ({
        code: line.code,
        label: line.label,
        labelAr: line.labelAr,
        kind: line.kind,
        origin: line.payItemId ? 'RUBRIQUE' : line.salaryAdvanceId ? 'ADVANCE' : 'STATUTORY',
        base: amountOrNull(line.base),
        rate: amountOrNull(line.rate),
        units: amountOrNull(line.units),
        amount: amount(line.amount),
      })),
      gross: amount(slip.grossSalary),
      contributionBase: amount(slip.contributionBase),
      employeeContributions: amount(slip.employeeContributions),
      employerContributions: amount(slip.employerContributions),
      irgBase: amount(slip.irgBase),
      irg: amount(slip.irgAmount),
      otherDeductions: amount(slip.otherDeductions),
      net: amount(slip.netPay),
      netInWordsFr: slip.netPayInWordsFr,
      tax,
      yearToDate: {
        gross: toAmount(sum(year.map((s) => exact(s.grossSalary)))),
        irg: toAmount(sum(year.map((s) => exact(s.irgAmount)))),
        net: toAmount(sum(year.map((s) => exact(s.netPay)))),
      },
      leaveBalance: await readLeaveBalance(deps, tx, scope, slip.employee, lastDay(month)),
      ruleset: { code: run.ruleset.code, version: run.ruleset.version },
      validatedAt: run.validatedAt?.toISOString() ?? null,
      recordHash: run.recordHash,
    };
  });
};
