import { D, roundMoney, sum, toAmount, ZERO, type Amount, type Decimal } from '@zaki/fiscal-engine';

export { D, roundMoney, sum, toAmount, ZERO, type Amount, type Decimal };

/** A balance split in the two columns of a report. */
export const debitSide = (balance: Decimal): string => toAmount(balance.gt(0) ? balance : ZERO);
export const creditSide = (balance: Decimal): string =>
  toAmount(balance.lt(0) ? balance.negated() : ZERO);
