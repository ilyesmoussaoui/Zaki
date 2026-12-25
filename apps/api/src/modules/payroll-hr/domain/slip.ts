import {
  computeSlip,
  D,
  Decimal,
  FiscalError,
  round4,
  roundMoney,
  sum,
  toAmount,
  ZERO,
  ruleset as legal,
  type IrgRule,
  type LegalRuleset,
  type SlipResult,
} from '@zaki/fiscal-engine';
import { evaluate, FormulaError, parseFormula, type Values } from './formula.js';
import type { MonthTime } from './time.js';
import { VARIABLE_NAMES } from './variables.js';

export type RubriqueKind = 'EARNING' | 'DEDUCTION' | 'EMPLOYER_CHARGE' | 'INFORMATION';
export type RubriqueMethod = 'FIXED' | 'RATE_OF_BASE' | 'UNITS_TIMES_RATE' | 'FORMULA';

/** A rubrique as it applies to one employee: their own value wins over the default. */
export interface AppliedRubrique {
  readonly payItemId: string;
  readonly code: string;
  readonly labelFr: string;
  readonly labelAr: string | null;
  readonly kind: RubriqueKind;
  readonly method: RubriqueMethod;
  readonly value: Decimal | null;
  readonly rate: Decimal | null;
  readonly units: Decimal | null;
  readonly formula: string | null;
  readonly isContributory: boolean;
  readonly irgRule: IrgRule;
  /** Given to everyone: left out of the slip when it comes to nothing. */
  readonly automatic: boolean;
  readonly position: number;
}

export interface SlipLine {
  readonly payItemId: string | null;
  readonly salaryAdvanceId: string | null;
  readonly code: string;
  readonly labelFr: string;
  readonly labelAr: string | null;
  readonly kind: RubriqueKind;
  readonly base: Decimal | null;
  readonly rate: Decimal | null;
  readonly units: Decimal | null;
  readonly amount: Decimal;
}

export interface SlipIssue {
  readonly severity: 'BLOCKING' | 'WARNING';
  readonly code: string;
  readonly params?: Readonly<Record<string, string>>;
}

export interface AdvanceDue {
  readonly id: string;
  readonly amount: Decimal;
}

export interface SlipFacts {
  readonly ruleset: LegalRuleset;
  readonly fund: 'CNAS' | 'CACOBATPH';
  readonly irgCategory: 'STANDARD' | 'REDUCED';
  readonly baseSalary: Decimal;
  readonly monthlyHours: Decimal;
  readonly dailyHours: Decimal;
  /** Apprentices and part-time workers may earn less than the legal minimum. */
  readonly minimumApplies: boolean;
  readonly seniorityYears: number;
  readonly children: number;
  readonly time: MonthTime;
  readonly rubriques: readonly AppliedRubrique[];
  /** Commissions to pay with this slip. */
  readonly commissions: Decimal;
  readonly advances: readonly AdvanceDue[];
  /** A correction keeps what was taken from advances, whatever the new net is. */
  readonly keepAdvances?: boolean;
}

export interface Slip {
  readonly lines: readonly SlipLine[];
  readonly result: SlipResult;
  readonly paidDays: Decimal;
  readonly workedHours: Decimal;
  readonly variables: Readonly<Record<string, string>>;
  /** False when no rubrique of the slip pays the commissions: they stay due. */
  readonly paysCommissions: boolean;
  readonly issues: readonly SlipIssue[];
}

const STATUTORY_LABELS: Readonly<Record<string, { fr: string; ar: string }>> = {
  CNAS: { fr: 'Cotisation CNAS', ar: 'اشتراك الضمان الاجتماعي CNAS' },
  CACOBATPH_LEAVE: { fr: 'CACOBATPH, congés payés', ar: 'CACOBATPH، العطل المدفوعة' },
  CACOBATPH_WEATHER: {
    fr: 'CACOBATPH, chômage intempéries',
    ar: 'CACOBATPH، البطالة بسبب سوء الأحوال الجوية',
  },
};
export const labelOfScheme = (scheme: string): { fr: string; ar: string } =>
  STATUTORY_LABELS[scheme] ?? { fr: scheme, ar: scheme };

const count = (value: number): Decimal => D(String(value));

/** The amount of one rubrique, with what the payslip shows to explain it. */
function evaluateRubrique(
  item: AppliedRubrique,
  values: Values,
): Pick<SlipLine, 'base' | 'rate' | 'units' | 'amount'> {
  const own: Values = {
    ...values,
    VALEUR: item.value ?? ZERO,
    TAUX: item.rate ?? ZERO,
    QUANTITE: item.units ?? ZERO,
  };
  const formula = (fallback: string) =>
    evaluate(parseFormula(item.formula ?? fallback, VARIABLE_NAMES), own);
  const share = item.rate === null ? D('1') : item.rate.div(100);
  switch (item.method) {
    case 'FIXED':
      return {
        base: null,
        rate: null,
        // Arrears print the number of months they cover.
        units: item.units,
        amount: roundMoney(item.value ?? ZERO),
      };
    case 'RATE_OF_BASE': {
      const base = formula('SALAIRE_BASE');
      return { base, rate: item.rate, units: null, amount: roundMoney(base.times(share)) };
    }
    case 'UNITS_TIMES_RATE': {
      const units = item.units ?? formula('QUANTITE');
      const price = item.value ?? own.TAUX_HORAIRE ?? ZERO;
      return {
        base: price,
        rate: item.rate,
        units,
        amount: roundMoney(units.times(price).times(share)),
      };
    }
    case 'FORMULA':
      return { base: null, rate: item.rate, units: null, amount: roundMoney(formula('0')) };
  }
}

const readsCommissions = (formula: string | null): boolean =>
  /\bCOMMISSIONS\b/i.test(formula ?? '');

export function buildSlip(facts: SlipFacts): Slip {
  const { ruleset, time } = facts;
  const issues: SlipIssue[] = [];
  const minimum = legal.number(ruleset, 'snmg_monthly');
  const hourly = facts.monthlyHours.isZero()
    ? ZERO
    : round4(facts.baseSalary.div(facts.monthlyHours));
  const fixed: Values = {
    SALAIRE_BASE: facts.baseSalary,
    TAUX_HORAIRE: hourly,
    TAUX_JOUR: round4(hourly.times(facts.dailyHours)),
    HEURES_MOIS: facts.monthlyHours,
    PRESENCE: time.presence,
    JOURS_PAYES: time.paidDays,
    JOURS_PRESENCE: time.attendedDays,
    HEURES_TRAVAILLEES: time.workedHours,
    HEURES_ABSENCE: time.absenceHours,
    HS50: time.overtime50,
    HS75: time.overtime75,
    HS100: time.overtime100,
    ANCIENNETE: count(facts.seniorityYears),
    ENFANTS: count(facts.children),
    SNMG: minimum,
    COMMISSIONS: facts.commissions,
  };

  const lines: SlipLine[] = [];
  const applied: { item: AppliedRubrique; amount: Decimal }[] = [];
  const total = (keep: (item: AppliedRubrique) => boolean) =>
    sum(applied.filter(({ item }) => keep(item)).map(({ amount }) => amount));
  const ordered = [...facts.rubriques].sort(
    (a, b) => a.position - b.position || (a.code < b.code ? -1 : 1),
  );
  for (const item of ordered) {
    try {
      const line = evaluateRubrique(item, {
        ...fixed,
        BRUT: total((i) => i.kind === 'EARNING'),
        COTISABLE: total((i) => i.isContributory),
      });
      if (item.automatic && line.amount.isZero()) continue;
      applied.push({ item, amount: line.amount });
      lines.push({
        payItemId: item.payItemId,
        salaryAdvanceId: null,
        code: item.code,
        labelFr: item.labelFr,
        labelAr: item.labelAr,
        kind: item.kind,
        ...line,
      });
    } catch (error) {
      if (!(error instanceof FormulaError) && !(error instanceof FiscalError)) throw error;
      issues.push({
        severity: 'BLOCKING',
        code: 'formula_error',
        params: { rubrique: item.code, reason: error.code },
      });
    }
  }

  const paysCommissions =
    facts.commissions.isZero() ||
    applied.some(
      ({ item, amount }) =>
        item.kind === 'EARNING' && !amount.isZero() && readsCommissions(item.formula),
    );
  if (!paysCommissions && !facts.keepAdvances) {
    issues.push({
      severity: 'WARNING',
      code: 'commissions_unpaid',
      params: { amount: toAmount(facts.commissions) },
    });
  }

  const amounts = (kind: RubriqueKind) =>
    applied.filter(({ item }) => item.kind === kind).map(({ amount }) => amount);
  const compute = (advances: readonly Decimal[]) =>
    computeSlip({
      ruleset,
      fund: facts.fund,
      irgCategory: facts.irgCategory,
      earnings: applied
        .filter(({ item }) => item.kind === 'EARNING')
        .map(({ item, amount }) => ({
          amount,
          isContributory: item.isContributory,
          irgRule: item.irgRule,
          ...(item.units && item.irgRule === 'BACK_PAY'
            ? { months: Math.max(1, Number(item.units.toFixed(0))) }
            : {}),
        })),
      deductions: [...amounts('DEDUCTION'), ...advances],
      employerCharges: amounts('EMPLOYER_CHARGE'),
    });

  // An advance never takes more than what is left to pay. The rest waits for next month.
  let available = Decimal.max(ZERO, compute([]).net);
  const taken = facts.advances.flatMap(({ id, amount }) => {
    const part = facts.keepAdvances ? amount : Decimal.min(amount, available);
    if (part.isZero()) return [];
    if (part.lt(amount)) issues.push({ severity: 'WARNING', code: 'advance_reduced' });
    available = available.minus(part);
    return [{ id, amount: part }];
  });
  const result = compute(taken.map((t) => t.amount));

  const statutory = (
    code: string,
    labels: { fr: string; ar: string },
    kind: RubriqueKind,
    base: Decimal,
    rate: Decimal | null,
    amount: Decimal,
  ) => {
    if (base.isZero() && amount.isZero()) return;
    lines.push({
      payItemId: null,
      salaryAdvanceId: null,
      code,
      labelFr: labels.fr,
      labelAr: labels.ar,
      kind,
      base,
      rate,
      units: null,
      amount,
    });
  };
  for (const c of result.contributions.filter((x) => x.payer === 'EMPLOYEE')) {
    statutory(c.scheme, labelOfScheme(c.scheme), 'DEDUCTION', c.base, c.rate, c.amount);
  }
  const { tax } = result;
  statutory(
    'IRG',
    { fr: 'IRG sur salaire', ar: 'الضريبة على الدخل الإجمالي للأجور' },
    'DEDUCTION',
    tax.monthlyBase,
    null,
    tax.monthly.irg,
  );
  statutory(
    'IRG_PRIMES',
    { fr: 'IRG sur primes non mensuelles', ar: 'الضريبة على المنح غير الشهرية' },
    'DEDUCTION',
    tax.occasionalBase,
    legal.number(ruleset, 'irg_occasional_rate'),
    tax.occasional,
  );
  statutory(
    'IRG_RAPPELS',
    { fr: 'IRG sur rappels', ar: 'الضريبة على المستحقات السابقة' },
    'DEDUCTION',
    tax.backPayBase,
    null,
    tax.backPay,
  );
  for (const { id, amount } of taken) {
    lines.push({
      payItemId: null,
      salaryAdvanceId: id,
      code: 'AVANCE',
      labelFr: 'Retenue sur avance',
      labelAr: 'اقتطاع من التسبيق',
      kind: 'DEDUCTION',
      base: null,
      rate: null,
      units: null,
      amount,
    });
  }
  for (const c of result.contributions.filter((x) => x.payer === 'EMPLOYER')) {
    statutory(c.scheme, labelOfScheme(c.scheme), 'EMPLOYER_CHARGE', c.base, c.rate, c.amount);
  }

  if (result.net.isNeg()) issues.push({ severity: 'BLOCKING', code: 'net_negative' });
  if (time.missingPunches > 0) {
    issues.push({
      severity: 'WARNING',
      code: 'missing_punches',
      params: { count: String(time.missingPunches) },
    });
  }
  if (
    facts.minimumApplies &&
    time.absenceHours.isZero() &&
    result.contributionBase.lt(minimum.times(time.presence))
  ) {
    issues.push({
      severity: 'WARNING',
      code: 'below_minimum_wage',
      params: { minimum: toAmount(minimum) },
    });
  }
  return {
    lines,
    result,
    paidDays: time.paidDays,
    workedHours: time.workedHours,
    paysCommissions,
    // A correction reads them back: it must not find commissions this slip did not pay.
    variables: Object.fromEntries(
      Object.entries({ ...fixed, COMMISSIONS: paysCommissions ? facts.commissions : ZERO }).map(
        ([name, value]) => [name, toAmount(value)],
      ),
    ),
    issues,
  };
}
