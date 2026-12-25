import { Decimal } from 'decimal.js';

/** Wide enough for NUMERIC(18,4) times NUMERIC(18,8). The default of 20 digits is not. */
const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP });
export type Money = Decimal;

/** Accepts what Prisma returns as well: its Decimal is another class, so it goes through text. */
export const D = (value: string | { toString(): string }): Money => new Exact(value.toString());
export const ZERO = D('0');
export const sum = (values: Iterable<Money>): Money => {
  let total = ZERO;
  for (const value of values) total = total.plus(value);
  return total;
};
export const min = (a: Money, b: Money): Money => (a.lt(b) ? a : b);
export const max = (a: Money, b: Money): Money => (a.gt(b) ? a : b);
/** The form of every amount on the wire, in the database and in a hash. Never `-0.0000`. */
export const text4 = (value: Money): string => (value.isZero() ? '0.0000' : value.toFixed(4));
/** Two decimals, half away from zero (fiscal-dz.md, section 5.1). */
export const round2 = (value: Money): Money => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
