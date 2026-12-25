import { ZERO, type Exact } from '../../catalog-colisage/index.js';

/**
 * Whether an agreed exchange difference fits what the bank did. Null when it does not.
 *
 * The bank paid less than was recorded: what is left of the debt is a gain, and all of it goes.
 * It took more: the debt is settled and part of the payments is left over, which is a loss. Those
 * may also contain an advance for another file, so the user says how much of them is the loss.
 */
export function settledDifference(
  debt: { readonly recorded: Exact; readonly remaining: Exact; readonly unallocated: Exact },
  agreed: Exact,
): 'GAIN' | 'LOSS' | null {
  const isPartlyPaid = debt.remaining.gt(0) && debt.remaining.lt(debt.recorded);
  if (isPartlyPaid && agreed.eq(debt.remaining.neg())) return 'GAIN';
  const isPaid = debt.remaining.lte(ZERO);
  return isPaid && agreed.gt(0) && agreed.lte(debt.unallocated) ? 'LOSS' : null;
}
