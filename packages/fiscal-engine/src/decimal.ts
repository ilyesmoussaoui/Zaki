import { Decimal as Base } from 'decimal.js';

/**
 * The Decimal of every fiscal computation: 40 significant digits, half away from zero.
 * A separate clone, so no other package can change these settings.
 */
export const Decimal = Base.clone({
  precision: 40,
  rounding: Base.ROUND_HALF_UP,
  toExpNeg: -40,
  toExpPos: 40,
});
export type Decimal = Base;
/** What callers may pass. A JavaScript number is refused by the type and at run time. */
export type Amount = string | Base;

export class FiscalError extends Error {
  constructor(
    /** Stable, for example `AVOIR_QUANTITY_EXCEEDED`. */
    readonly code: string,
    readonly params: Readonly<Record<string, string>> = {},
  ) {
    super(code);
    this.name = 'FiscalError';
  }
}

const PLAIN = /^-?\d+(\.\d+)?$/;

export function D(value: Amount): Decimal {
  if (typeof value === 'string') {
    if (!PLAIN.test(value)) throw new FiscalError('NOT_A_DECIMAL', { value });
    return new Decimal(value);
  }
  if (!Base.isDecimal(value) || !value.isFinite()) throw new FiscalError('NOT_A_DECIMAL');
  return new Decimal(value);
}

export const ZERO: Decimal = new Decimal(0);

/** R2 of fiscal-dz.md, section 5.1. */
export const roundMoney = (value: Amount): Decimal => D(value).toDecimalPlaces(2);
/** R4: unit prices, quantities, PMP and landed cost. */
export const round4 = (value: Amount): Decimal => D(value).toDecimalPlaces(4);

export const sum = (values: Iterable<Amount>): Decimal => {
  let total = ZERO;
  for (const value of values) total = total.plus(D(value));
  return total;
};

const fixed = (value: Amount, places: number): string => {
  const exact = D(value);
  const text = exact.toFixed(places);
  if (!exact.eq(text)) {
    throw new FiscalError('TOO_MANY_DECIMALS', { value: exact.toFixed(), places: `${places}` });
  }
  return exact.isZero() ? ZERO.toFixed(places) : text;
};
/**
 * The form used on the wire, in the database and in hashes: exactly 4 decimals, never
 * `-0.0000`. It refuses to round, because rounding belongs to the rules above.
 */
export const toAmount = (value: Amount): string => fixed(value, 4);
/** Exchange rates and unit conversion factors: 8 decimals. */
export const toFactor = (value: Amount): string => fixed(value, 8);
