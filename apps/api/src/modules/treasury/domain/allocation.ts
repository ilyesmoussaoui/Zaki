import { D, type Decimal } from '@zaki/fiscal-engine';

export interface Owed {
  readonly entryId: string;
  readonly left: Decimal;
}
export interface Share {
  readonly entryId: string;
  readonly amount: Decimal;
}

/** Fills the items in the order given, until the money or the items run out. */
export function settleInOrder(amount: Decimal, items: readonly Owed[]): Share[] {
  let rest = amount;
  const shares: Share[] = [];
  for (const { entryId, left } of items) {
    if (rest.lte(0)) break;
    if (left.lte(0)) continue;
    const share = D(left.lt(rest) ? left : rest);
    shares.push({ entryId, amount: share });
    rest = rest.minus(share);
  }
  return shares;
}

export const total = (amounts: readonly Decimal[]): Decimal =>
  amounts.reduce((sum, amount) => sum.plus(amount), D(0));

/**
 * A split payment is several receipts, and the ledger matches each of them. The first part
 * pays the first items, the next part continues where it stopped. Money left over stays with
 * its own part as an advance.
 */
export function shareBetweenParts(
  parts: readonly Decimal[],
  shares: readonly Share[],
): readonly (readonly Share[])[] {
  const queue = shares.map((share) => ({ ...share }));
  return parts.map((part) => {
    let rest = part;
    const mine: Share[] = [];
    while (rest.gt(0)) {
      const next = queue[0];
      if (!next) break;
      const amount = D(next.amount.lt(rest) ? next.amount : rest);
      mine.push({ entryId: next.entryId, amount });
      rest = rest.minus(amount);
      next.amount = next.amount.minus(amount);
      if (next.amount.lte(0)) queue.shift();
    }
    return mine;
  });
}
