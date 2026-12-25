import type { RulesetContent } from '@zaki/fiscal-engine';
import { AppError } from '../../../platform/kernel/index.js';
import { D, invalidField, ONE, round2, text4, type Exact } from '../../catalog-colisage/index.js';
import { total } from './landed-cost.js';

export interface TypedTax {
  readonly tvaCode: string;
  readonly baseHt: string;
  readonly tvaAmount: string;
}

/** A paper may round line by line where we round once. More than this is a mistake. */
const TOLERANCE = ONE;

const rateOf = (rules: Pick<RulesetContent, 'tvaRates'>, code: string, path: string): Exact => {
  const found = rules.tvaRates.find((rate) => rate.code === code);
  if (!found) throw invalidField(path, 'unknown');
  return D(found.rate);
};
const tvaOn = (base: Exact, rate: Exact) => round2(base.mul(rate).div(100));

function accept(tvaCode: string, typed: Exact, expected: Exact): void {
  if (typed.minus(expected).abs().lte(TOLERANCE)) return;
  throw new AppError('imports.tva_mismatch', { params: { tvaCode, expected: text4(expected) } });
}

/** Customs prints its own base: the value of the goods with the duties, not the duties alone. */
export function customsTaxes(
  rules: Pick<RulesetContent, 'tvaRates'>,
  typed: readonly TypedTax[],
): TypedTax[] {
  if (new Set(typed.map((tax) => tax.tvaCode)).size !== typed.length) {
    throw invalidField('taxes', 'repeated');
  }
  return typed.map((tax, index) => {
    const rate = rateOf(rules, tax.tvaCode, `taxes.${index}.tvaCode`);
    accept(tax.tvaCode, D(tax.tvaAmount), tvaOn(D(tax.baseHt), rate));
    return tax;
  });
}

/** For an invoice the base follows from its lines. What the supplier printed is what is owed. */
export function invoiceTaxes(
  rules: Pick<RulesetContent, 'tvaRates'>,
  lines: readonly { readonly tvaCode: string; readonly amount: Exact }[],
  typed: readonly TypedTax[] = [],
): TypedTax[] {
  const bases = new Map<string, Exact[]>();
  for (const [index, line] of lines.entries()) {
    if (rateOf(rules, line.tvaCode, `charges.${index}.tvaCode`).isZero()) continue;
    bases.set(line.tvaCode, [...(bases.get(line.tvaCode) ?? []), line.amount]);
  }
  const strange = typed.findIndex((tax) => !bases.has(tax.tvaCode));
  if (strange >= 0) throw invalidField(`taxes.${strange}.tvaCode`, 'unused_rate');
  return [...bases].map(([tvaCode, amounts]) => {
    const base = total(amounts);
    const expected = tvaOn(base, rateOf(rules, tvaCode, 'taxes'));
    const printed = typed.find((tax) => tax.tvaCode === tvaCode);
    if (printed) accept(tvaCode, D(printed.tvaAmount), expected);
    return {
      tvaCode,
      baseHt: text4(base),
      tvaAmount: printed ? printed.tvaAmount : text4(expected),
    };
  });
}
