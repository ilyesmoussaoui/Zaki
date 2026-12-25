import { D, Decimal, FiscalError, roundMoney, ZERO, type Amount } from './decimal.js';
import { byLowerBound, number, text, type RulesetContent } from './ruleset.js';

/** Fractions stay exact until the last step: `137/51` is never turned into a decimal. */
function fraction(content: RulesetContent, key: string): { over: Decimal; under: Decimal } {
  const [over, under] = text(content, key).split('/');
  if (!over || !under) throw new FiscalError('RULESET_INCOMPLETE', { key });
  return { over: D(over), under: D(under) };
}

export interface IrgResult {
  /** Tax by slices, before the reduction. */
  readonly gross: Decimal;
  readonly abatement: Decimal;
  /** The formula for low pay replaced the plain result. */
  readonly smoothed: boolean;
  readonly irg: Decimal;
}

/** Monthly IRG on salaries. Unlike stamp duty, each rate applies to its own slice. */
export function irgOnSalary(
  content: RulesetContent,
  taxablePay: Amount,
  /** `REDUCED`: disabled workers and general-scheme pensioners. */
  category: 'STANDARD' | 'REDUCED' = 'STANDARD',
): IrgResult {
  const pay = D(taxablePay);
  if (pay.isNeg()) throw new FiscalError('PAY_NEGATIVE');
  let gross = ZERO;
  for (const slice of byLowerBound(content.irgBrackets)) {
    if (pay.lte(slice.lowerExclusive)) break;
    const top = slice.upperInclusive === null ? pay : Decimal.min(pay, slice.upperInclusive);
    gross = gross.plus(top.minus(slice.lowerExclusive).times(slice.rate).div(100));
  }
  const wanted = gross.times(number(content, 'irg_abatement_rate')).div(100);
  const abatement = Decimal.min(
    gross,
    Decimal.min(
      number(content, 'irg_abatement_max'),
      Decimal.max(number(content, 'irg_abatement_min'), wanted),
    ),
  );
  const after = gross.minus(abatement);

  if (pay.lte(number(content, 'irg_exempt_up_to'))) {
    return { gross, abatement, smoothed: false, irg: ZERO };
  }
  const prefix = category === 'REDUCED' ? 'irg_reduced_smoothing' : 'irg_smoothing';
  const smoothed = pay.lte(number(content, `${prefix}_up_to`));
  let irg = after;
  if (smoothed) {
    const factor = fraction(content, `${prefix}_factor`);
    const offset = fraction(content, `${prefix}_offset`);
    irg = after
      .times(factor.over)
      .times(offset.under)
      .minus(offset.over.times(factor.under))
      .div(factor.under.times(offset.under));
  }
  return { gross, abatement, smoothed, irg: roundMoney(Decimal.max(ZERO, irg)) };
}

/** One contribution on one slip, rounded once. */
export function contribution(
  content: RulesetContent,
  scheme: string,
  payer: 'EMPLOYEE' | 'EMPLOYER',
  base: Amount,
): Decimal {
  const found = content.contributionRates.find((r) => r.scheme === scheme && r.payer === payer);
  if (!found) throw new FiscalError('CONTRIBUTION_UNKNOWN', { scheme, payer });
  return roundMoney(D(base).times(found.rate).div(100));
}
