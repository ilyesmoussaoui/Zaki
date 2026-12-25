import { D, round4, type Amount, type Decimal } from './decimal.js';

/**
 * Weighted average cost after goods arrive. A stock at or below zero has no value left to
 * average, so the arriving cost becomes the PMP.
 */
export function pmpAfterReceipt(input: {
  readonly quantityBefore: Amount;
  readonly pmpBefore: Amount;
  readonly quantityIn: Amount;
  readonly unitCost: Amount;
}): Decimal {
  const before = D(input.quantityBefore);
  const arriving = D(input.quantityIn);
  if (before.lte(0) || before.plus(arriving).lte(0)) return round4(input.unitCost);
  return round4(
    before.times(input.pmpBefore).plus(arriving.times(input.unitCost)).div(before.plus(arriving)),
  );
}
