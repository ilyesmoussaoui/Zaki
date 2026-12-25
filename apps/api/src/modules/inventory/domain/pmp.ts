import { round4, ZERO, type Exact } from '../../catalog-colisage/index.js';

/** What a company owns of one product, over all its warehouses. */
export interface CostState {
  readonly quantity: Exact;
  readonly value: Exact;
  /** Weighted average cost of one base unit. Kept when stock falls to zero. */
  readonly pmp: Exact;
}
export const NO_STOCK: CostState = { quantity: ZERO, value: ZERO, pmp: ZERO };

export interface CostStep {
  readonly after: CostState;
  /** Frozen on the movement. `value` is always the change of the stock value. */
  readonly unitCost: Exact;
  readonly value: Exact;
}

const step = (before: CostState, after: CostState, unitCost: Exact): CostStep => ({
  after,
  unitCost,
  value: after.value.minus(before.value),
});

/**
 * Goods come in: PMP = (Q × PMP + Q_in × C_in) / (Q + Q_in).
 *
 * The stored value stands in for Q × PMP, so the rounding of one receipt is not carried into the
 * next. When stock was at or below zero there is nothing to average with, and the new cost
 * applies. The value then also absorbs what the units sold in advance really cost.
 */
export function receive(before: CostState, quantity: Exact, unitCost: Exact): CostStep {
  const after = before.quantity.plus(quantity);
  if (!before.quantity.gt(0)) {
    return step(
      before,
      { quantity: after, value: round4(after.mul(unitCost)), pmp: unitCost },
      unitCost,
    );
  }
  const value = before.value.plus(round4(quantity.mul(unitCost)));
  return step(before, { quantity: after, value, pmp: round4(value.div(after)) }, unitCost);
}

/** Goods leave at the current PMP, which does not change. The last unit takes the last centime. */
export function issue(before: CostState, quantity: Exact): CostStep {
  const { pmp } = before;
  const after = before.quantity.minus(quantity);
  const rest = before.value.minus(round4(quantity.mul(pmp)));
  const value = !after.gt(0) ? round4(after.mul(pmp)) : rest.lt(0) ? ZERO : rest;
  return step(before, { quantity: after, value, pmp }, pmp);
}

export interface Revaluation {
  readonly step: CostStep;
  /** Part of the difference that belongs to units still in stock. */
  readonly absorbed: Exact;
  /** Part that belongs to units already gone: a cost of the period, not of the stock. */
  readonly expensed: Exact;
}

/**
 * The true cost of `quantity` units turns out to be `difference` dinars higher or lower than what
 * was recorded, for example when the invoice differs from the receipt. Past movements stay as they
 * are. Null when nothing of it is still in stock.
 */
export function revalue(
  before: CostState,
  quantity: Exact,
  difference: Exact,
): Revaluation | { readonly step: null; readonly absorbed: Exact; readonly expensed: Exact } {
  const kept = before.quantity.lt(quantity) ? before.quantity : quantity;
  let absorbed = kept.gt(0) ? round4(difference.mul(kept).div(quantity)) : ZERO;
  // A stock value cannot fall below zero.
  if (before.value.plus(absorbed).lt(0)) absorbed = before.value.neg();
  const expensed = difference.minus(absorbed);
  if (absorbed.isZero()) return { step: null, absorbed: ZERO, expensed };
  const value = before.value.plus(absorbed);
  const pmp = round4(value.div(before.quantity));
  return {
    step: step(before, { quantity: before.quantity, value, pmp }, pmp),
    absorbed,
    expensed,
  };
}
