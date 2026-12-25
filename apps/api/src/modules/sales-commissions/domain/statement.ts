import { D, Decimal, sum, ZERO } from '@zaki/fiscal-engine';
import { monthOf, type IsoDate, type Month } from './month.js';
import { amountOf, applyTerms, type Bases, type LadderResult, type Terms } from './scale.js';

/** One line of what a rep earns on: a part of a payment, on one document, in one scale. */
export interface Accrual {
  readonly allocationId: string;
  readonly documentId: string;
  readonly familyId: string | null;
  /** Decides the month it belongs to. */
  readonly collectedOn: IsoDate;
  /** Later when a payment is undone: the loss belongs to the month of the payment. */
  readonly occurredOn: IsoDate;
  readonly collected: Decimal;
  readonly base: Decimal;
}

export interface Adjustment {
  readonly month: Month;
  readonly before: Decimal;
  readonly after: Decimal;
}
export interface Totals {
  readonly commission: Decimal;
  readonly adjustment: Decimal;
  readonly correction: Decimal;
  readonly carriedIn: Decimal;
}
export interface Result {
  readonly collected: Decimal;
  readonly base: Decimal;
  readonly ladders: readonly LadderResult[];
  readonly commission: Decimal;
  readonly adjustments: readonly Adjustment[];
  readonly adjustment: Decimal;
}

const byFamily = (rows: readonly Pick<Accrual, 'familyId' | 'base'>[]): Bases => {
  const bases = new Map<string | null, Decimal>();
  for (const r of rows) bases.set(r.familyId, (bases.get(r.familyId) ?? ZERO).plus(r.base));
  return bases;
};

/**
 * What a month brings. An earlier month that changed is worked out twice, as it was paid and
 * as it now is, with its own terms, and the difference is added here. So after a bounced check
 * a rep gives back exactly what that check had brought, even if it had opened a higher tier.
 */
export function computeMonth(request: {
  readonly month: Month;
  readonly rows: readonly Accrual[];
  readonly termsOf: (month: Month) => Terms;
  /** Rows of an earlier month that are already in a validated statement. */
  readonly settled: (month: Month) => readonly Pick<Accrual, 'familyId' | 'base'>[];
}): Result {
  const { month, rows, termsOf, settled } = request;
  const months = Map.groupBy(rows, (r) => monthOf(r.collectedOn));
  const own = months.get(month) ?? [];
  const ladders = applyTerms(termsOf(month), byFamily(own));
  const adjustments = [...months]
    .filter(([m]) => m !== month)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([m, added]) => {
      const terms = termsOf(m);
      const paid = settled(m);
      const total = (list: Parameters<typeof byFamily>[0]) =>
        amountOf(applyTerms(terms, byFamily(list)));
      return { month: m, before: total(paid), after: total([...paid, ...added]) };
    });
  return {
    collected: sum(own.map((r) => r.collected)),
    base: sum(own.map((r) => r.base)),
    ladders,
    commission: amountOf(ladders),
    adjustments,
    adjustment: sum(adjustments.map((a) => a.after.minus(a.before))),
  };
}

export const totalOf = (t: Totals): Decimal =>
  sum([t.commission, t.adjustment, t.correction, t.carriedIn]);
export const payableOf = (total: Decimal): Decimal => Decimal.max(total, ZERO);
/** What a rep still owes after this month. */
export const carriedOut = (total: Decimal): Decimal => Decimal.min(total, D('0'));
