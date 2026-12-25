import { payrollRunPayload } from '@zaki/fiscal-engine';
import type { Prisma } from '../../platform/database/index.js';
import type { ChainRecord, ChainSerializer } from '../audit-isca/index.js';
import type { TenantTx } from './ports.js';
import { identityFrom, withLines } from './use-cases/slips.js';

const content = { ruleset: true, payslips: { include: withLines } } as const;
type Row = Prisma.PayrollRunGetPayload<{ include: typeof content }>;

function payloadOf(row: Row): ChainRecord['payload'] {
  if (!row.validatedAt || !row.ruleset.contentSha256) throw new Error('The run is not validated');
  const text = (value: { toFixed(): string }) => value.toFixed();
  const optional = (value: { toFixed(): string } | null) => value && text(value);
  return payrollRunPayload({
    id: row.id,
    dossierId: row.dossierId,
    year: row.periodYear,
    month: row.periodMonth,
    runNo: row.runNo,
    correctsId: row.correctsId,
    ruleset: {
      code: row.ruleset.code,
      version: row.ruleset.version,
      sha256: row.ruleset.contentSha256,
    },
    validatedById: row.validatedById,
    validatedAt: row.validatedAt.toISOString(),
    totals: {
      gross: text(row.totalGross),
      employeeContributions: text(row.totalEmployeeContributions),
      employerContributions: text(row.totalEmployerContributions),
      irg: text(row.totalIrg),
      net: text(row.totalNet),
    },
    slips: row.payslips.map((slip) => ({
      id: slip.id,
      employeeId: slip.employeeId,
      contractId: slip.contractId,
      identity: identityFrom(slip),
      workedDays: text(slip.workedDays),
      workedHours: text(slip.workedHours),
      gross: text(slip.grossSalary),
      contributionBase: text(slip.contributionBase),
      employeeContributions: text(slip.employeeContributions),
      employerContributions: text(slip.employerContributions),
      irgBase: text(slip.irgBase),
      irg: text(slip.irgAmount),
      otherDeductions: text(slip.otherDeductions),
      net: text(slip.netPay),
      lines: slip.payslipLines.map((line) => ({
        lineNo: line.lineNo,
        code: line.code,
        label: line.label,
        kind: line.kind,
        base: optional(line.base),
        rate: optional(line.rate),
        units: optional(line.units),
        amount: text(line.amount),
      })),
    })),
  }) as ChainRecord['payload'];
}

const read = (tx: TenantTx, ids: readonly string[]) =>
  tx.payrollRun.findMany({ where: { id: { in: [...ids] } }, include: content });

/** What will be hashed when the run is validated by that person at that moment. */
export async function payloadToValidate(
  tx: TenantTx,
  id: string,
  validation: { readonly validatedById: string | null; readonly validatedAt: Date },
): Promise<ChainRecord['payload']> {
  const [row] = await read(tx, [id]);
  if (!row) throw new Error('The run to validate is gone');
  return payloadOf({ ...row, ...validation });
}

/** Lets the verifier find a run or a payslip that was changed after its validation. */
export const payrollRunSerializer: ChainSerializer = {
  type: 'PAYROLL_RUN',
  payloads: async (tx, ids) =>
    new Map((await read(tx, ids)).map((row) => [row.id, payloadOf(row)] as const)),
};
