import type { CanonicalValue } from '../canonical.js';
import { toAmount, type Amount } from '../decimal.js';

/** A validated payroll run, as read back from its rows. */
export interface PayrollRunRecord {
  readonly id: string;
  readonly dossierId: string;
  readonly year: number;
  readonly month: number;
  readonly runNo: number;
  readonly correctsId: string | null;
  readonly ruleset: { readonly code: string; readonly version: number; readonly sha256: string };
  readonly validatedById: string | null;
  /** UTC with milliseconds. */
  readonly validatedAt: string;
  readonly totals: {
    readonly gross: Amount;
    readonly employeeContributions: Amount;
    readonly employerContributions: Amount;
    readonly irg: Amount;
    readonly net: Amount;
  };
  readonly slips: readonly {
    readonly id: string;
    readonly employeeId: string;
    readonly contractId: string | null;
    /** Name, code, social security number and job title on the day of validation. */
    readonly identity: Readonly<Record<string, string | null>>;
    readonly workedDays: Amount;
    readonly workedHours: Amount;
    readonly gross: Amount;
    readonly contributionBase: Amount;
    readonly employeeContributions: Amount;
    readonly employerContributions: Amount;
    readonly irgBase: Amount;
    readonly irg: Amount;
    readonly otherDeductions: Amount;
    readonly net: Amount;
    readonly lines: readonly {
      readonly lineNo: number;
      readonly code: string;
      readonly label: string;
      readonly kind: string;
      readonly base: Amount | null;
      readonly rate: Amount | null;
      readonly units: Amount | null;
      readonly amount: Amount;
    }[];
  }[];
}

const optional = (value: Amount | null) => (value === null ? null : toAmount(value));
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `payroll_run.v1` of fiscal-dz.md, section 3. Slips follow their id, lines their number. */
export function payrollRunPayload(run: PayrollRunRecord): CanonicalValue {
  return {
    schema: 'payroll_run.v1',
    id: run.id,
    dossier_id: run.dossierId,
    period: `${run.year}-${`${run.month}`.padStart(2, '0')}`,
    run_no: `${run.runNo}`,
    corrects_id: run.correctsId,
    ruleset: {
      code: run.ruleset.code,
      version: `${run.ruleset.version}`,
      content_sha256: run.ruleset.sha256,
    },
    validated_by_id: run.validatedById,
    validated_at: run.validatedAt,
    totals: {
      gross: toAmount(run.totals.gross),
      employee_contributions: toAmount(run.totals.employeeContributions),
      employer_contributions: toAmount(run.totals.employerContributions),
      irg: toAmount(run.totals.irg),
      net: toAmount(run.totals.net),
    },
    slips: [...run.slips]
      .sort((a, b) => byText(a.id, b.id))
      .map((slip) => ({
        id: slip.id,
        employee_id: slip.employeeId,
        contract_id: slip.contractId,
        identity: { ...slip.identity },
        worked_days: toAmount(slip.workedDays),
        worked_hours: toAmount(slip.workedHours),
        gross: toAmount(slip.gross),
        contribution_base: toAmount(slip.contributionBase),
        employee_contributions: toAmount(slip.employeeContributions),
        employer_contributions: toAmount(slip.employerContributions),
        irg_base: toAmount(slip.irgBase),
        irg: toAmount(slip.irg),
        other_deductions: toAmount(slip.otherDeductions),
        net: toAmount(slip.net),
        lines: [...slip.lines]
          .sort((a, b) => a.lineNo - b.lineNo)
          .map((line) => ({
            line_no: `${line.lineNo}`,
            code: line.code,
            label: line.label,
            kind: line.kind,
            base: optional(line.base),
            rate: optional(line.rate),
            units: optional(line.units),
            amount: toAmount(line.amount),
          })),
      })),
  };
}
