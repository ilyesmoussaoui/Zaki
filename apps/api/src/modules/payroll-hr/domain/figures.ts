import { D, Decimal, sum, toAmount, ZERO } from '@zaki/fiscal-engine';
import type { RubriqueKind, Slip } from './slip.js';

/** What a payslip row stores. A correcting run stores differences in the same columns. */
export const FIGURES = [
  'workedDays',
  'workedHours',
  'grossSalary',
  'contributionBase',
  'employeeContributions',
  'employerContributions',
  'irgBase',
  'irgAmount',
  'otherDeductions',
  'netPay',
] as const;
export type Figures = Readonly<Record<(typeof FIGURES)[number], Decimal>>;

export interface FigureLine {
  readonly payItemId: string | null;
  readonly salaryAdvanceId: string | null;
  readonly code: string;
  readonly label: string;
  readonly labelAr: string | null;
  readonly kind: RubriqueKind;
  readonly base: Decimal | null;
  readonly rate: Decimal | null;
  readonly units: Decimal | null;
  readonly amount: Decimal;
}

/** Bases and taxes that the declarations and the payslip explain. Signed, like the figures. */
export interface TaxDetail {
  readonly monthlyBase: Decimal;
  readonly slices: Decimal;
  readonly abatement: Decimal;
  readonly smoothed: boolean;
  readonly monthly: Decimal;
  readonly occasionalBase: Decimal;
  readonly occasional: Decimal;
  readonly backPayBase: Decimal;
  readonly backPay: Decimal;
}
export interface SlipFigures {
  readonly figures: Figures;
  readonly lines: readonly FigureLine[];
  readonly tax: TaxDetail;
  readonly absenceHours: Decimal;
}

export const figuresOf = (slip: Slip): SlipFigures => {
  const { result } = slip;
  return {
    figures: {
      workedDays: slip.paidDays,
      workedHours: slip.workedHours,
      grossSalary: result.gross,
      contributionBase: result.contributionBase,
      employeeContributions: result.employeeContributions,
      employerContributions: result.employerContributions,
      irgBase: result.tax.base,
      irgAmount: result.tax.total,
      otherDeductions: result.otherDeductions,
      netPay: result.net,
    },
    lines: slip.lines.map(({ labelFr, ...line }) => ({ ...line, label: labelFr })),
    tax: {
      monthlyBase: result.tax.monthlyBase,
      slices: result.tax.monthly.gross,
      abatement: result.tax.monthly.abatement,
      smoothed: result.tax.monthly.smoothed,
      monthly: result.tax.monthly.irg,
      occasionalBase: result.tax.occasionalBase,
      occasional: result.tax.occasional,
      backPayBase: result.tax.backPayBase,
      backPay: result.tax.backPay,
    },
    absenceHours: D(slip.variables.HEURES_ABSENCE ?? '0'),
  };
};

const zeroFigures = Object.fromEntries(FIGURES.map((key) => [key, ZERO])) as Figures;
const zeroTax: TaxDetail = {
  monthlyBase: ZERO,
  slices: ZERO,
  abatement: ZERO,
  smoothed: false,
  monthly: ZERO,
  occasionalBase: ZERO,
  occasional: ZERO,
  backPayBase: ZERO,
  backPay: ZERO,
};
/** For somebody who should have had no payslip that month. */
export const NOTHING: SlipFigures = {
  figures: zeroFigures,
  lines: [],
  tax: zeroTax,
  absenceHours: ZERO,
};

const keyOf = (line: FigureLine) =>
  [line.kind, line.payItemId ?? line.code, line.salaryAdvanceId ?? ''].join('|');
const taxOf = (
  pick: (key: Exclude<keyof TaxDetail, 'smoothed'>) => Decimal,
  smoothed: boolean,
) => ({
  monthlyBase: pick('monthlyBase'),
  slices: pick('slices'),
  abatement: pick('abatement'),
  smoothed,
  monthly: pick('monthly'),
  occasionalBase: pick('occasionalBase'),
  occasional: pick('occasional'),
  backPayBase: pick('backPayBase'),
  backPay: pick('backPay'),
});

/** The month as it stands after its ordinary run and every correction. */
export function addUp(slips: readonly SlipFigures[]): SlipFigures {
  const [only] = slips;
  if (only && slips.length === 1) return only;
  const lines = new Map<string, FigureLine>();
  for (const line of slips.flatMap((s) => s.lines)) {
    const known = lines.get(keyOf(line));
    const plus = (a: Decimal | null, b: Decimal | null) => (a && b ? a.plus(b) : (a ?? b));
    lines.set(
      keyOf(line),
      known
        ? {
            ...known,
            amount: known.amount.plus(line.amount),
            // Statutory bases add up; the price of an hour does not.
            base: line.payItemId ? known.base : plus(known.base, line.base),
            units: plus(known.units, line.units),
          }
        : line,
    );
  }
  return {
    figures: Object.fromEntries(
      FIGURES.map((key) => [key, sum(slips.map((s) => s.figures[key]))]),
    ) as Figures,
    lines: [...lines.values()],
    tax: taxOf(
      (key) => sum(slips.map((s) => s.tax[key])),
      slips.some((s) => s.tax.smoothed),
    ),
    absenceHours: sum(slips.map((s) => s.absenceHours)),
  };
}

/** What a correcting run must record so that the month ends up as `target`. Null: nothing. */
export function difference(target: SlipFigures, current: SlipFigures): SlipFigures | null {
  const before = new Map(current.lines.map((line) => [keyOf(line), line]));
  const lines: FigureLine[] = [];
  const add = (line: FigureLine, old: FigureLine | undefined) => {
    const amount = line.amount.minus(old?.amount ?? ZERO);
    if (amount.isZero()) return;
    const minus = (a: Decimal | null, b: Decimal | null) =>
      a === null ? null : b === null ? a : a.minus(b);
    const sameRate = !old || (line.rate === null ? old.rate === null : old.rate?.eq(line.rate));
    lines.push({
      ...line,
      amount,
      base: line.payItemId ? line.base : minus(line.base, old?.base ?? null),
      rate: sameRate ? line.rate : null,
      units: minus(line.units, old?.units ?? null),
    });
  };
  for (const line of target.lines) {
    add(line, before.get(keyOf(line)));
    before.delete(keyOf(line));
  }
  for (const old of before.values()) {
    const negate = (value: Decimal | null) => (value === null ? null : value.neg());
    if (old.amount.isZero()) continue;
    lines.push({
      ...old,
      amount: old.amount.neg(),
      base: old.payItemId ? old.base : negate(old.base),
      units: negate(old.units),
    });
  }
  const figures = Object.fromEntries(
    FIGURES.map((key) => [key, target.figures[key].minus(current.figures[key])]),
  ) as Figures;
  if (lines.length === 0 && FIGURES.every((key) => figures[key].isZero())) return null;
  return {
    figures,
    lines,
    tax: taxOf((key) => target.tax[key].minus(current.tax[key]), target.tax.smoothed),
    absenceHours: target.absenceHours.minus(current.absenceHours),
  };
}

export const totalsOf = (slips: readonly { readonly figures: Figures }[]) => {
  const total = (key: keyof Figures) => sum(slips.map((s) => s.figures[key]));
  return {
    gross: total('grossSalary'),
    employeeContributions: total('employeeContributions'),
    employerContributions: total('employerContributions'),
    irg: total('irgAmount'),
    otherDeductions: total('otherDeductions'),
    net: total('netPay'),
  };
};
export type Totals = ReturnType<typeof totalsOf>;
export const amountsOf = <K extends string>(values: Readonly<Record<K, Decimal>>) =>
  Object.fromEntries(
    Object.entries<Decimal>(values).map(([key, value]) => [key, toAmount(value)]),
  ) as Record<K, string>;
