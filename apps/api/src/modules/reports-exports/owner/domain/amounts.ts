import { D, sum, toAmount, ZERO, type Decimal } from '@zaki/fiscal-engine';

export { D, sum, ZERO, type Decimal };

/** Stored amounts have four decimals. Products of a price and a quantity have more. */
export const text4 = (value: string | Decimal): string => toAmount(D(value).toDecimalPlaces(4));

/** `part` in percent of `whole`, two decimals. Null when there is no whole. */
export function rateOf(part: Decimal, whole: Decimal): string | null {
  return whole.gt(ZERO) ? toAmount(part.div(whole).times(100).toDecimalPlaces(2)) : null;
}
