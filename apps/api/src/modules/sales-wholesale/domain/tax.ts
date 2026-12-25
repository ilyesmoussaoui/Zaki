import { shareInProportion } from '@zaki/fiscal-engine';
import { sum, ZERO, type Money } from './money.js';
import type { TaxRow } from './totals.js';

export interface GoodsLine {
  readonly tvaCode: string;
  readonly isService: boolean;
  readonly ht: Money;
  /** The day the goods left: the BL's, or the invoice's own. */
  readonly deliveredOn: string;
}
export interface TaxPoint {
  readonly tvaCode: string;
  readonly tvaRate: Money;
  readonly date: string;
  readonly baseHt: Money;
  readonly tvaAmount: Money;
}

/**
 * TVA on goods falls due on delivery, so an invoice for several BLs has one tax point per day.
 * The parts add up to the TVA printed on the invoice. Services are left out: their TVA falls
 * due when the client pays.
 */
export function goodsTaxPoints(
  taxes: readonly TaxRow[],
  lines: readonly GoodsLine[],
): TaxPoint[] {
  return taxes.flatMap((tax) => {
    const goods = lines.filter(
      (line) => line.tvaCode === tax.tvaCode && !line.isService && line.ht.gt(ZERO),
    );
    const byDay = [...Map.groupBy(goods, (line) => line.deliveredOn)]
      .map(([date, of]) => ({ date, baseHt: sum(of.map((line) => line.ht)) }))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    const parts = shareInProportion(
      tax.tvaAmount.minus(tax.serviceTva),
      byDay.map((day) => day.baseHt),
    );
    return byDay.map((day, index) => ({
      ...day,
      tvaCode: tax.tvaCode,
      tvaRate: tax.tvaRate,
      tvaAmount: parts[index] ?? ZERO,
    }));
  });
}
