import { D, round2, sum, ZERO, type Money } from './money.js';

export type SalesType = 'DEVIS' | 'BC' | 'BL' | 'FACTURE' | 'AVOIR';

/** What each document can become. Any step may be skipped. */
const NEXT: Readonly<Record<SalesType, readonly SalesType[]>> = {
  DEVIS: ['BC', 'BL', 'FACTURE'],
  BC: ['BL', 'FACTURE'],
  BL: ['FACTURE'],
  FACTURE: ['AVOIR'],
  AVOIR: [],
};
export const canBecome = (from: SalesType, to: SalesType): boolean => NEXT[from].includes(to);

export const linkKindOf = (source: SalesType): 'CONVERTS' | 'INVOICES' | 'CORRECTS' =>
  source === 'FACTURE' ? 'CORRECTS' : source === 'BL' ? 'INVOICES' : 'CONVERTS';

/** Avoirs that lower an amount. The others give back a quantity. */
export const isAmountCorrection = (reason: string | null): boolean =>
  reason === 'PRICE_CORRECTION' || reason === 'DISCOUNT';

export type Fulfilment = 'NOT_APPLICABLE' | 'OPEN' | 'PARTIAL' | 'COMPLETE';

/** How far later documents have used this one. A Facture or an avoir has nothing to deliver. */
export function fulfilmentOf(
  type: SalesType,
  lines: readonly { readonly quantity: Money; readonly used: Money }[],
): Fulfilment {
  if (type === 'FACTURE' || type === 'AVOIR') return 'NOT_APPLICABLE';
  if (lines.every((line) => line.used.gte(line.quantity))) return 'COMPLETE';
  return lines.some((line) => line.used.gt(ZERO)) ? 'PARTIAL' : 'OPEN';
}

export interface DeliveredLine {
  readonly tvaRate: Money;
  readonly ht: Money;
  readonly quantity: Money;
  readonly used: Money;
}

/**
 * What a BL still puts at risk. Untouched, its own TTC and deposits to the centime. Partly
 * invoiced, the value of what remains, rounded once per rate like the invoice that will follow,
 * and the same share of the deposits as of the goods.
 */
export function uninvoicedOf(
  lines: readonly DeliveredLine[],
  bill: { readonly ttc: Money; readonly deposit: Money },
): Money {
  if (lines.every((line) => line.used.lte(ZERO))) return bill.ttc.plus(bill.deposit);
  const left = (line: DeliveredLine) =>
    line.ht.times(line.quantity.minus(line.used)).div(line.quantity);
  const rates = [...new Set(lines.map((line) => line.tvaRate.toFixed(4)))];
  const all = sum(lines.map((line) => line.quantity));
  const open = all.minus(sum(lines.map((line) => line.used)));
  return sum([
    ...rates.map((rate) => {
      const base = round2(sum(lines.filter((l) => l.tvaRate.eq(D(rate))).map(left)));
      return base.plus(round2(base.times(D(rate)).div(100)));
    }),
    round2(bill.deposit.times(open).div(all)),
  ]);
}

/** The same remainder split for the accounts, without the deposits. */
export function amountsLeft(
  lines: readonly (DeliveredLine & { readonly isService: boolean })[],
  bill: { readonly ht: Money; readonly tva: Money },
): { readonly goodsHt: Money; readonly servicesHt: Money; readonly tva: Money } {
  const left = (line: DeliveredLine) =>
    line.ht.times(line.quantity.minus(line.used)).div(line.quantity);
  const servicesHt = round2(sum(lines.filter((line) => line.isService).map(left)));
  if (lines.every((line) => line.used.lte(ZERO))) {
    return { goodsHt: bill.ht.minus(servicesHt), servicesHt, tva: bill.tva };
  }
  const rates = [...new Set(lines.map((line) => line.tvaRate.toFixed(4)))];
  const bases = rates.map((rate) => ({
    rate,
    ht: round2(sum(lines.filter((line) => line.tvaRate.eq(D(rate))).map(left))),
  }));
  return {
    goodsHt: sum(bases.map((base) => base.ht)).minus(servicesHt),
    servicesHt,
    tva: sum(bases.map(({ rate, ht }) => round2(ht.times(D(rate)).div(100)))),
  };
}
