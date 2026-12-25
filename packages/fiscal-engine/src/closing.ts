import { D, sum, type Amount, type Decimal } from './decimal.js';

/** Cash part of a daily closing. fiscal-dz.md, section 8. */
export function closeCash(input: {
  readonly opening: Amount;
  /** Receipts, stamp duty received, transfers in. */
  readonly entries: readonly Amount[];
  /** Refunds, expenses, transfers out, as positive amounts. */
  readonly withdrawals: readonly Amount[];
  readonly counted: Amount;
}): { totalIn: Decimal; totalOut: Decimal; expected: Decimal; difference: Decimal } {
  const totalIn = sum(input.entries);
  const totalOut = sum(input.withdrawals);
  const expected = D(input.opening).plus(totalIn).minus(totalOut);
  return { totalIn, totalOut, expected, difference: D(input.counted).minus(expected) };
}

/** Total sold since the cashbox was created. It is never reset. */
export const runningTotal = (before: Amount, salesTtc: Amount, avoirTtc: Amount): Decimal =>
  D(before).plus(salesTtc).minus(avoirTtc);
