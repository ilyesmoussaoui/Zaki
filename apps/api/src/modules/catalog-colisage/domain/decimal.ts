import * as engine from '@zaki/fiscal-engine';

/**
 * The fiscal engine's Decimal, so a price is computed with the same precision and rounding as the
 * invoice made from it. Only the entry point differs: values also arrive from the database.
 */
export type Exact = engine.Decimal;
export const { ZERO, round4, roundMoney: round2 } = engine;

/** Accepts strings and the values Prisma returns. Never a number. */
export const D = (value: string | { toFixed(): string }): Exact =>
  engine.D(typeof value === 'string' ? value : value.toFixed());
export const ONE = D('1');

export const floor = (value: Exact): Exact => value.floor();

/** Rounds to what NUMERIC(18,4) and the wire hold. Never `-0.0000`. */
export const text4 = (value: Exact): string => engine.toAmount(round4(value));
export const text8 = (value: Exact): string => engine.toFactor(value);
