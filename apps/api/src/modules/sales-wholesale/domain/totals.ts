import {
  computeDocument,
  D as exact,
  type Amount,
  type DocumentAmounts,
  type DocumentDiscount,
  type LegalRuleset,
} from '@zaki/fiscal-engine';
import { D, min, round2, sum, ZERO, type Money } from './money.js';

export interface PricedLine {
  readonly lineNo: number;
  /** In the unit sold. */
  readonly packagingQuantity: Amount;
  readonly unitPriceHt: Amount;
  readonly discountRate: Amount;
  readonly isFreeGoods: boolean;
  readonly tvaCode: string;
  readonly isService: boolean;
}

export interface TaxRow {
  readonly tvaCode: string;
  readonly tvaRate: Money;
  readonly baseHt: Money;
  readonly tvaAmount: Money;
  /** The part whose TVA falls due when the client pays. */
  readonly serviceHt: Money;
  readonly serviceTva: Money;
}

/** Splits each rate between goods, taxed on delivery, and services, taxed on payment. */
export const withServices = (
  taxes: readonly {
    readonly tvaCode: string;
    readonly rate: Money;
    readonly base: Money;
    readonly tva: Money;
  }[],
  lines: readonly { readonly tvaCode: string; readonly isService: boolean; readonly ht: Money }[],
): TaxRow[] =>
  taxes.map((tax) => {
    const serviceHt = sum(
      lines.filter((l) => l.isService && l.tvaCode === tax.tvaCode).map((l) => l.ht),
    );
    // On a base made only of services, the two amounts must be the same to the centime.
    const serviceTva = serviceHt.eq(tax.base)
      ? tax.tva
      : min(round2(serviceHt.times(tax.rate).div(100)), tax.tva);
    return {
      tvaCode: tax.tvaCode,
      tvaRate: tax.rate,
      baseHt: tax.base,
      tvaAmount: tax.tva,
      serviceHt,
      serviceTva,
    };
  });

export function computeTotals(
  rules: LegalRuleset,
  lines: readonly PricedLine[],
  discount: DocumentDiscount | undefined,
): DocumentAmounts & { readonly rows: readonly TaxRow[] } {
  const amounts = computeDocument(rules, {
    lines: lines.map((line) => ({
      lineNo: line.lineNo,
      quantity: line.packagingQuantity,
      unitPrice: line.unitPriceHt,
      discounts: [line.discountRate],
      isFree: line.isFreeGoods,
      tvaCode: line.tvaCode,
    })),
    discount,
  });
  const services = new Set(lines.filter((l) => l.isService).map((l) => l.lineNo));
  const rows = withServices(
    amounts.taxes,
    amounts.lines.map((l) => ({ ...l, isService: services.has(l.lineNo) })),
  );
  return { ...amounts, rows };
}

/**
 * The TVA of services that falls due when a document goes from one settled amount to another.
 * Cumulative, so any number of payments adds up to the TVA printed, to the centime.
 */
export function serviceTvaDue(
  tax: Pick<TaxRow, 'serviceHt' | 'serviceTva'>,
  owed: Money,
  settled: { readonly before: Money; readonly after: Money },
): { readonly base: Money; readonly tva: Money } {
  const reached = (total: Money, upTo: Money) =>
    owed.eq(ZERO) || upTo.gte(owed) ? total : round2(total.times(upTo).div(owed));
  const step = (total: Money) =>
    reached(total, settled.after).minus(reached(total, settled.before));
  return { base: step(tax.serviceHt), tva: step(tax.serviceTva) };
}

/** The net price of one base unit, to compare prices given for different packagings. */
export const netPrice = (unitPriceHt: Amount, discountRate: Amount): Money =>
  exact(unitPriceHt).times(D('100').minus(exact(discountRate)));
