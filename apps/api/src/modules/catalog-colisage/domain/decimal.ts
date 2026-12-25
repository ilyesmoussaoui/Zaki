import { Decimal } from 'decimal.js';

/**
 * Two NUMERIC(18,4) values multiply to 36 digits. The library's default of 20 would round them
 * silently, so this copy keeps enough for every product and sum before one explicit rounding.
 */
const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP });
export type Exact = Decimal;

/** Accepts strings and the values Prisma returns. Never a number. */
export const D = (value: string | { toString(): string }): Decimal => new Exact(value.toString());
export const ZERO = D('0');
export const ONE = D('1');

export const round2 = (value: Decimal): Decimal => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
export const round4 = (value: Decimal): Decimal => value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
export const floor = (value: Decimal): Decimal => value.toDecimalPlaces(0, Decimal.ROUND_FLOOR);

/** On the wire, in the hash and in NUMERIC(18,4). `-0.0000` is not allowed there. */
export const text4 = (value: Decimal): string => {
  const rounded = round4(value);
  return (rounded.isZero() ? ZERO : rounded).toFixed(4);
};
export const text8 = (value: Decimal): string => value.toFixed(8);
