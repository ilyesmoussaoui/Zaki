import { sum, type Decimal } from '@zaki/fiscal-engine';
import { D, round2, text4, ZERO } from '../../catalog-colisage/index.js';

export type Money = Decimal;
export { D, round2, sum, text4, ZERO };
/** What the client owes for a document: TTC and deposits. Stamp duty is paid with the cash. */
export const owedOf = (document: {
  readonly totalTtc: Parameters<typeof D>[0];
  readonly packagingDepositTotal: Parameters<typeof D>[0];
}): Money => D(document.totalTtc).plus(D(document.packagingDepositTotal));
export const min = (a: Money, b: Money): Money => (a.lt(b) ? a : b);
export const max = (a: Money, b: Money): Money => (a.gt(b) ? a : b);
