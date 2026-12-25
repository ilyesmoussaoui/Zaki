import { D, sum, ZERO, type Amount, type Decimal } from './decimal.js';

/** Cash part of a daily closing. fiscal-dz.md, section 8. */
export function closeCash(input: {
  readonly opening: Amount;
  /** Receipts, stamp duty received, transfers in. */
  readonly entries: readonly Amount[];
  /** Refunds, expenses, transfers out, as positive amounts. */
  readonly withdrawals: readonly Amount[];
  readonly counted: Amount;
}): { totalIn: Decimal; totalOut: Decimal; expected: Decimal; difference: Decimal } {
  const totalIn = sum(input.entries);
  const totalOut = sum(input.withdrawals);
  const expected = D(input.opening).plus(totalIn).minus(totalOut);
  return { totalIn, totalOut, expected, difference: D(input.counted).minus(expected) };
}

/** Total sold since the cashbox was created. It is never reset. */
export const runningTotal = (before: Amount, salesTtc: Amount, avoirTtc: Amount): Decimal =>
  D(before).plus(salesTtc).minus(avoirTtc);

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
  readonly rounding: CashRounding;
}

/**
 * The largest gap that comes from centimes alone. Nobody can hand over or give back centimes, so
 * each cash movement that has some is settled at the dinar just below or just above.
 */
export interface CashRounding {
  readonly missing: Decimal;
  readonly extra: Decimal;
}

function roundingOf(movements: readonly CashMovement[]): CashRounding {
  let [missing, extra] = [ZERO, ZERO];
  for (const { direction, amount } of movements) {
    const above = amount.mod('1');
    if (above.isZero()) continue;
    const below = D('1').minus(above);
    missing = missing.plus(direction === 'IN' ? above : below);
    extra = extra.plus(direction === 'IN' ? below : above);
  }
  return { missing, extra };
}

/** Whether a difference is no more than the centimes of the day explain. */
export const isRoundingGap = (
  difference: Amount,
  { missing, extra }: { readonly missing: Amount; readonly extra: Amount },
): boolean => {
  const gap = D(difference);
  return !gap.isZero() && gap.gte(D(missing).neg()) && gap.lte(extra);
};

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
    rounding: roundingOf(movements),
  };
}

/** Value of the notes and coins counted, by face value in dinars. */
export const countedTotal = (counts: Readonly<Record<string, number | undefined>>): Decimal =>
  sum(Object.entries(counts).map(([value, number]) => D(value).mul(D(String(number ?? '0')))));
