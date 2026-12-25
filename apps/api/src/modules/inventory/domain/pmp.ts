import { pmpAfterReceipt } from '@zaki/fiscal-engine';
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
/** With nothing left there is no value left, and a negative stock is worth a negative amount. */
const worth = (quantity: Exact, pmp: Exact) => round4(quantity.mul(pmp));

/**
 * Goods come in and move the PMP. When stock was at or below zero the new cost applies to
 * everything, so the value also absorbs what the units sold in advance really cost.
 */
export function receive(before: CostState, quantity: Exact, unitCost: Exact): CostStep {
  const after = before.quantity.plus(quantity);
  const pmp = pmpAfterReceipt({
    quantityBefore: before.quantity,
    pmpBefore: before.pmp,
    quantityIn: quantity,
    unitCost,
  });
  const value =
    before.quantity.gt(0) && after.gt(0)
      ? before.value.plus(worth(quantity, unitCost))
      : worth(after, pmp);
  return step(before, { quantity: after, value, pmp }, unitCost);
}

/** Goods leave at the current PMP, which does not change. The last unit takes the last centime. */
export function issue(before: CostState, quantity: Exact): CostStep {
  const { pmp } = before;
  const after = before.quantity.minus(quantity);
  const rest = before.value.minus(worth(quantity, pmp));
  const value = !after.gt(0) ? worth(after, pmp) : rest.lt(0) ? ZERO : rest;
  return step(before, { quantity: after, value, pmp }, pmp);
}

/**
 * Takes back a receipt entered by mistake, at the cost it came in with, so the PMP returns to
 * what it was. When the rest would then have no value left, the goods leave at the PMP instead.
 */
export function takeBack(before: CostState, quantity: Exact, unitCost: Exact): CostStep {
  const after = before.quantity.minus(quantity);
  const value = before.value.minus(worth(quantity, unitCost));
  if (!after.gt(0) || value.lt(0)) return issue(before, quantity);
  return step(before, { quantity: after, value, pmp: round4(value.div(after)) }, unitCost);
}

export interface Revaluation {
  /** Zero quantity. Its value is the part that belongs to units still in stock. */
  readonly step: CostStep;
  /** Part that belongs to units already gone: a cost of the period, not of the stock. */
  readonly expensed: Exact;
}

/**
 * The true cost of `quantity` units turns out to be `difference` dinars higher or lower than what
 * was recorded, for example when the invoice differs from the receipt. Past movements stay.
 */
export function revalue(before: CostState, quantity: Exact, difference: Exact): Revaluation {
  const kept = before.quantity.lt(quantity) ? before.quantity : quantity;
  let absorbed = kept.gt(0) ? round4(difference.mul(kept).div(quantity)) : ZERO;
  // A stock value cannot fall below zero.
  if (before.value.plus(absorbed).lt(0)) absorbed = before.value.neg();
  const value = before.value.plus(absorbed);
  const pmp = absorbed.isZero() ? before.pmp : round4(value.div(before.quantity));
  return {
    step: step(before, { quantity: before.quantity, value, pmp }, pmp),
    expensed: difference.minus(absorbed),
  };
}

export type Costing =
  /** Out at the PMP. In at the PMP too, for a surplus found while counting. */
  | { readonly kind: 'CURRENT' }
  /** In at this cost: a purchase, or a client's return at the cost it left with. */
  | { readonly kind: 'AT'; readonly unitCost: Exact }
  | { readonly kind: 'TAKE_BACK'; readonly unitCost: Exact }
  /** Second leg of a transfer: puts back the value the first leg took. */
  | { readonly kind: 'MIRROR' }
  | { readonly kind: 'REVALUE'; readonly units: Exact; readonly difference: Exact };

/** One row of the ledger. `previous` is the row written just before it. */
export function costOf(
  before: CostState,
  quantity: Exact,
  costing: Costing,
  previous: CostStep | null,
): { readonly step: CostStep; readonly expensed: Exact } {
  const plain = (result: CostStep) => ({ step: result, expensed: ZERO });
  switch (costing.kind) {
    case 'CURRENT':
      return plain(
        quantity.lt(0) ? issue(before, quantity.neg()) : receive(before, quantity, before.pmp),
      );
    case 'AT':
      return plain(receive(before, quantity, costing.unitCost));
    case 'TAKE_BACK':
      return plain(takeBack(before, quantity.neg(), costing.unitCost));
    case 'MIRROR': {
      if (!previous) throw new Error('A transfer writes its outgoing row first');
      const after = {
        quantity: before.quantity.plus(quantity),
        value: before.value.minus(previous.value),
        pmp: before.pmp,
      };
      return plain(step(before, after, previous.unitCost));
    }
    case 'REVALUE':
      return revalue(before, costing.units, costing.difference);
  }
}
