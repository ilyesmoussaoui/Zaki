import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { D, round4, text8, type Exact } from './decimal.js';

export type PackagingLevel = z.output<typeof api.packagingLevel>;
const RANK: Readonly<Record<PackagingLevel, number>> = { BASE: 0, INNER: 1, CARTON: 2, PALLET: 3 };

export interface LevelInput {
  readonly level: PackagingLevel;
  readonly containsQuantity: string;
  readonly isSalesDefault: boolean;
  readonly isPurchaseDefault: boolean;
}
export interface Level {
  readonly containsQuantity: string;
  readonly baseQuantity: string;
  readonly isSalesDefault: boolean;
  readonly isPurchaseDefault: boolean;
}
export type LadderFault = { readonly index: number; readonly field: string; readonly code: string };

/**
 * Turns "a carton holds 4 packs, a pack holds 6 bottles" into "a carton holds 24 bottles".
 * Levels come from the base unit upwards and each one contains the previous one.
 */
export function buildLadder(
  levels: readonly LevelInput[],
  unit: { readonly allowsDecimals: boolean },
): { readonly levels: Level[] } | { readonly fault: LadderFault } {
  const fault = (index: number, field: string, code: string) => ({ fault: { index, field, code } });
  const result: Level[] = [];
  const seen = new Set<string>();
  let base = D('1');
  let rank = -1;
  for (const [index, level] of levels.entries()) {
    if ((index === 0) !== (level.level === 'BASE')) return fault(index, 'level', 'base_first');
    if (RANK[level.level] < rank) return fault(index, 'level', 'wrong_order');
    rank = RANK[level.level];
    const contains = D(level.containsQuantity);
    if (!contains.gt(0)) return fault(index, 'containsQuantity', 'not_positive');
    if (index === 0 && !contains.eq(1)) return fault(index, 'containsQuantity', 'base_is_one');
    base = base.mul(contains);
    if (base.decimalPlaces() > 8 || base.gte('10000000000')) {
      return fault(index, 'containsQuantity', 'too_precise');
    }
    if (!unit.allowsDecimals && !base.isInteger()) {
      return fault(index, 'containsQuantity', 'not_whole');
    }
    const key = `${level.level} ${base.toString()}`;
    if (seen.has(key)) return fault(index, 'containsQuantity', 'duplicate_level');
    seen.add(key);
    result.push({
      containsQuantity: text8(contains),
      baseQuantity: text8(base),
      isSalesDefault: level.isSalesDefault,
      isPurchaseDefault: level.isPurchaseDefault,
    });
  }
  for (const field of ['isSalesDefault', 'isPurchaseDefault'] as const) {
    const chosen = result.flatMap((level, index) => (level[field] ? [index] : []));
    if (chosen.length > 1) return fault(chosen[1] ?? 0, field, 'one_default');
    // Without a choice the base unit is the default, so every product can be sold and bought.
    const first = result[0];
    if (chosen.length === 0 && first) result[0] = { ...first, [field]: true };
  }
  return { levels: result };
}

/**
 * Base units in a quantity typed in some packaging. Null when it is not exact: half a pack of
 * three bottles, or a quantity of kilos finer than 4 decimals.
 */
export function toBaseQuantity(
  quantity: Exact,
  packaging: { readonly baseQuantity: Exact },
  unit: { readonly allowsDecimals: boolean },
): Exact | null {
  const base = quantity.mul(packaging.baseQuantity);
  if (!unit.allowsDecimals) return base.isInteger() ? base : null;
  // A factor such as 0.33333333 never gives an exact product, so weights are rounded.
  return round4(base);
}
