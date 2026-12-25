import { D, Decimal, roundMoney, ZERO } from '@zaki/fiscal-engine';
import { periodOf, type IsoDate, type Period } from './calendar.js';
import type { AdvanceDue } from './slip.js';

export interface Advance {
  readonly id: string;
  readonly grantedOn: IsoDate;
  readonly amount: Decimal;
  readonly instalments: number;
  /** Already taken on validated payslips. */
  readonly recovered: Decimal;
}

/**
 * What to take this month. Recovery starts with the month of the advance. Instalments are
 * equal, except the last one, which takes the centimes that are left.
 */
export function advancesDue(month: Period, advances: readonly Advance[]): AdvanceDue[] {
  return advances
    .filter((a) => periodOf(a.grantedOn) <= month)
    .sort((a, b) => (a.grantedOn < b.grantedOn ? -1 : a.grantedOn > b.grantedOn ? 1 : 0))
    .flatMap((a) => {
      const left = a.amount.minus(a.recovered);
      if (left.lte(ZERO)) return [];
      const instalment = roundMoney(a.amount.div(D(String(a.instalments))));
      // A rest smaller than one dinar would otherwise become a payslip line of its own.
      const amount = left.minus(instalment).lt(1) ? left : Decimal.min(left, instalment);
      return [{ id: a.id, amount }];
    });
}
