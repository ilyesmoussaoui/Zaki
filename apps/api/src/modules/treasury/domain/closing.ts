import type { DENOMINATIONS } from '@zaki/contracts';
import { D, ZERO, type Decimal } from '@zaki/fiscal-engine';

export interface CashMovement {
  readonly kind: string;
  readonly direction: 'IN' | 'OUT';
  /** Stamp duty included. */
  readonly amount: Decimal;
  readonly stampDuty: Decimal;
}
export interface KindTotal {
  readonly kind: string;
  readonly count: number;
  readonly in: Decimal;
  readonly out: Decimal;
}
export interface CashDay {
  readonly byKind: readonly KindTotal[];
  readonly totalIn: Decimal;
  readonly totalOut: Decimal;
  /** Net of reversed receipts. */
  readonly stampDuty: Decimal;
  readonly stampCount: number;
  readonly expected: Decimal;
}

/** fiscal-dz.md, section 8. `opening` is what was counted at the last closing. */
export function cashDayTotals(opening: Decimal, movements: readonly CashMovement[]): CashDay {
  const byKind = new Map<string, { kind: string; count: number; in: Decimal; out: Decimal }>();
  let [totalIn, totalOut, stampDuty] = [ZERO, ZERO, ZERO];
  let stampCount = 0;
  for (const m of movements) {
    const line = byKind.get(m.kind) ?? { kind: m.kind, count: 0, in: ZERO, out: ZERO };
    byKind.set(m.kind, line);
    line.count += 1;
    if (m.direction === 'IN') {
      line.in = line.in.plus(m.amount);
      totalIn = totalIn.plus(m.amount);
      stampDuty = stampDuty.plus(m.stampDuty);
    } else {
      line.out = line.out.plus(m.amount);
      totalOut = totalOut.plus(m.amount);
      stampDuty = stampDuty.minus(m.stampDuty);
    }
    if (m.stampDuty.gt(0)) stampCount += 1;
  }
  return {
    byKind: [...byKind.values()].sort((a, b) => (a.kind < b.kind ? -1 : 1)),
    totalIn,
    totalOut,
    stampDuty,
    stampCount,
    expected: opening.plus(totalIn).minus(totalOut),
  };
}

export type Counts = Partial<Record<(typeof DENOMINATIONS)[number], number>>;

export const countedTotal = (counts: Counts): Decimal =>
  Object.entries(counts).reduce((sum, [value, number]) => sum.plus(D(value).mul(number)), ZERO);
