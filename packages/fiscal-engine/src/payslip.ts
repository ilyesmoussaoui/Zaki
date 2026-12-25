import { D, Decimal, roundMoney, sum, ZERO, type Amount } from './decimal.js';
import { contribution, irgOnSalary, type IrgResult } from './payroll.js';
import { number, text, type RulesetContent } from './ruleset.js';

/**
 * How a taxable earning is taxed (art. 104 CIDTA).
 * `MONTHLY`: with the salary, by slices. `OCCASIONAL`: a bonus not paid every month, at a flat
 * rate and without reduction. `BACK_PAY`: arrears, spread over the months they belong to.
 */
export type IrgRule = 'NONE' | 'MONTHLY' | 'OCCASIONAL' | 'BACK_PAY';

export interface SlipEarning {
  /** Negative for an absence. */
  readonly amount: Amount;
  readonly isContributory: boolean;
  readonly irgRule: IrgRule;
  /** Months covered by a `BACK_PAY`. */
  readonly months?: number;
}

export interface SlipInput {
  readonly ruleset: RulesetContent;
  /** `CACOBATPH`: building, public works and hydraulics. It comes on top of the CNAS. */
  readonly fund: 'CNAS' | 'CACOBATPH';
  readonly irgCategory: 'STANDARD' | 'REDUCED';
  readonly earnings: readonly SlipEarning[];
  readonly deductions: readonly Amount[];
  /** Charges set by the company, on top of the legal ones. */
  readonly employerCharges: readonly Amount[];
}

export interface SlipContribution {
  readonly scheme: string;
  readonly payer: 'EMPLOYEE' | 'EMPLOYER';
  readonly base: Decimal;
  readonly rate: Decimal;
  readonly amount: Decimal;
}

export interface SlipTax {
  /** Taxable pay of the month, after contributions, and how its tax was found. */
  readonly monthlyBase: Decimal;
  readonly monthly: IrgResult;
  readonly occasionalBase: Decimal;
  readonly occasional: Decimal;
  readonly backPayBase: Decimal;
  readonly backPay: Decimal;
  /** The three bases, and the three taxes. */
  readonly base: Decimal;
  readonly total: Decimal;
}

export interface SlipResult {
  readonly gross: Decimal;
  readonly contributionBase: Decimal;
  readonly contributions: readonly SlipContribution[];
  readonly employeeContributions: Decimal;
  readonly employerContributions: Decimal;
  readonly tax: SlipTax;
  readonly otherDeductions: Decimal;
  /** May be negative. Refusing to pay it is the caller's decision. */
  readonly net: Decimal;
}

const positive = (value: Decimal): Decimal => Decimal.max(ZERO, value);

/** `CONTRIBUTORY_GROSS` concerns everyone, `CNAS_BASE` construction only. */
const BASES = { CNAS: ['CONTRIBUTORY_GROSS'], CACOBATPH: ['CONTRIBUTORY_GROSS', 'CNAS_BASE'] };

/** Taxes on the whole payroll, such as training and apprenticeship. They are on no payslip. */
export const payrollTaxes = (ruleset: RulesetContent, totalGross: Amount): SlipContribution[] =>
  ruleset.contributionRates
    .filter((r) => r.baseCode === 'GROSS_PAYROLL')
    .map(({ scheme, payer, rate }) => ({
      scheme,
      payer,
      base: D(totalGross),
      rate: D(rate),
      amount: contribution(ruleset, scheme, payer, totalGross),
    }));

/** Gross to net. Earnings arrive already rounded to the centime, as printed. */
export function computeSlip(input: SlipInput): SlipResult {
  const { ruleset, earnings } = input;
  const total = (keep: (e: SlipEarning) => boolean) =>
    sum(earnings.filter(keep).map((e) => e.amount));

  const gross = total(() => true);
  const contributionBase = positive(total((e) => e.isContributory));
  const contributions = ruleset.contributionRates
    .filter((r) => BASES[input.fund].includes(r.baseCode))
    .map(({ scheme, payer, rate }) => ({
      scheme,
      payer,
      base: contributionBase,
      rate: D(rate),
      amount: contribution(ruleset, scheme, payer, contributionBase),
    }));
  const paidBy = (payer: string) =>
    sum(contributions.filter((c) => c.payer === payer).map((c) => c.amount));

  // Which contributions reduce taxable pay is a legal choice, so the ruleset names them.
  const deductible = text(ruleset, 'irg_deductible_schemes').split(',');
  const deducted = contributions.filter(
    (c) => c.payer === 'EMPLOYEE' && deductible.includes(c.scheme),
  );
  /** The employee's share on part of the pay, so that each kind of pay is taxed net of its own. */
  const shareOn = (base: Decimal) =>
    roundMoney(sum(deducted.map((c) => positive(base).times(c.rate).div(100))));
  const netOf = (rule: IrgRule) =>
    positive(
      total((e) => e.irgRule === rule).minus(
        shareOn(total((e) => e.irgRule === rule && e.isContributory)),
      ),
    );

  const occasionalBase = netOf('OCCASIONAL');
  const arrears = earnings
    .filter((e) => e.irgRule === 'BACK_PAY')
    .map((e) => ({
      base: positive(D(e.amount).minus(shareOn(e.isContributory ? D(e.amount) : ZERO))),
      months: e.months ?? 1,
    }));
  const taxedApart = sum([
    shareOn(total((e) => e.irgRule === 'OCCASIONAL' && e.isContributory)),
    ...earnings
      .filter((e) => e.irgRule === 'BACK_PAY' && e.isContributory)
      .map((e) => shareOn(D(e.amount))),
  ]);
  const monthlyBase = positive(
    total((e) => e.irgRule === 'MONTHLY')
      .minus(sum(deducted.map((c) => c.amount)))
      .plus(taxedApart),
  );
  const monthly = irgOnSalary(ruleset, monthlyBase, input.irgCategory);
  const occasional = occasionalBase.isZero()
    ? ZERO
    : roundMoney(occasionalBase.times(number(ruleset, 'irg_occasional_rate')).div(100));
  // Art. 128-3: the extra tax of one month's share, as many times as there are months.
  const backPay = sum(
    arrears.map(({ base, months }) =>
      roundMoney(
        irgOnSalary(ruleset, monthlyBase.plus(base.div(months)), input.irgCategory)
          .irg.minus(monthly.irg)
          .times(months),
      ),
    ),
  );
  const backPayBase = sum(arrears.map((a) => a.base));

  const tax: SlipTax = {
    monthlyBase,
    monthly,
    occasionalBase,
    occasional,
    backPayBase,
    backPay,
    base: sum([monthlyBase, occasionalBase, backPayBase]),
    total: sum([monthly.irg, occasional, backPay]),
  };
  const employeeContributions = paidBy('EMPLOYEE');
  const otherDeductions = sum(input.deductions);
  return {
    gross,
    contributionBase,
    contributions,
    employeeContributions,
    employerContributions: paidBy('EMPLOYER').plus(sum(input.employerCharges)),
    tax,
    otherDeductions,
    net: gross.minus(employeeContributions).minus(tax.total).minus(otherDeductions),
  };
}
