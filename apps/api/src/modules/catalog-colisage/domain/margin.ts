import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { D, round4, type Exact } from './decimal.js';

export type MarginStatus = z.output<typeof api.marginStatus>;

export interface MarginInput {
  /** What the client pays for the line, after every discount. Null when there is no price. */
  readonly lineHt: Exact | null;
  /** Cost of everything that leaves, bonus goods included. Null when a cost is unknown. */
  readonly cost: Exact | null;
  /** Percent of cost, or null when the product and its families set none. */
  readonly minimum: Exact | null;
}
export interface Margin {
  readonly status: MarginStatus;
  /** Percent of cost: 125 for a cost of 100 is 25. */
  readonly rate: Exact | null;
}

/**
 * Margin is measured on cost (taux de marge), the way Algerian wholesalers and price
 * regulations count it, not on the selling price (taux de marque).
 */
export function marginOf({ lineHt, cost, minimum }: MarginInput): Margin {
  if (lineHt === null || cost === null || !cost.gt(0)) return { status: 'UNKNOWN', rate: null };
  const rate = lineHt.minus(cost).div(cost).mul(100);
  // Compared before rounding, so 9.99996 % is not accepted as 10 %.
  const status = lineHt.lt(cost)
    ? 'BELOW_COST'
    : minimum !== null && rate.lt(minimum)
      ? 'BELOW_MINIMUM'
      : 'OK';
  return { status, rate: round4(rate) };
}

/** The product's own minimum, or that of the nearest family above it. */
export function minimumMargin(
  own: string | null,
  familyId: string | null,
  families: ReadonlyMap<string, { parentId: string | null; minMarginRate: string | null }>,
): Exact | null {
  if (own !== null) return D(own);
  for (const id of ancestry(familyId, families)) {
    const rate = families.get(id)?.minMarginRate ?? null;
    if (rate !== null) return D(rate);
  }
  return null;
}

/** A family and everything above it. Stops at a loop instead of running for ever. */
export function ancestry(
  familyId: string | null,
  families: ReadonlyMap<string, { parentId: string | null }>,
): string[] {
  const path: string[] = [];
  let id = familyId;
  while (id !== null && !path.includes(id)) {
    path.push(id);
    id = families.get(id)?.parentId ?? null;
  }
  return path;
}
