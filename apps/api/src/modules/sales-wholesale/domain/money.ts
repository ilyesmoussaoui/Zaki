import { D as exact, roundMoney, sum, toAmount, ZERO, type Decimal } from '@zaki/fiscal-engine';

export type Money = Decimal;
export { sum, ZERO };

/** Also takes what Prisma returns: its Decimal is another class, so it passes through text. */
export const D = (value: string | { toFixed(): string }): Money =>
  exact(typeof value === 'string' ? value : value.toFixed());
export const min = (a: Money, b: Money): Money => (a.lt(b) ? a : b);
export const max = (a: Money, b: Money): Money => (a.gt(b) ? a : b);
export const text4 = toAmount;
export const round2 = roundMoney;
