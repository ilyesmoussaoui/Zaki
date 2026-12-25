import { sum, type Decimal } from '@zaki/fiscal-engine';
import { D, round2, text4, ZERO } from '../../catalog-colisage/index.js';

export type Money = Decimal;
export { D, round2, sum, text4, ZERO };
export const min = (a: Money, b: Money): Money => (a.lt(b) ? a : b);
export const max = (a: Money, b: Money): Money => (a.gt(b) ? a : b);
