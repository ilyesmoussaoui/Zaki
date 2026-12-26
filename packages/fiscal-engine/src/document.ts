import { D, Decimal, FiscalError, roundMoney, sum, ZERO, type Amount } from './decimal.js';
import { tvaRate, type RulesetContent } from './ruleset.js';

/** fiscal-dz.md, sections 5.1 to 5.4. */
export interface LineInput {
  /** Unique in the document. It also decides who gets a leftover centime on a tie. */
  readonly lineNo: number;
  /** As sold: 12 cartons, priced by the carton. */
  readonly quantity: Amount;
  readonly unitPrice: Amount;
  /** Percentages, applied one after the other before rounding. */
  readonly discounts?: readonly Amount[];
  /** The bonus units of a 10+1. Stock moves, the base does not. */
  readonly isFree?: boolean;
  readonly tvaCode: string;
}

export interface LineAmounts {
  readonly lineNo: number;
  readonly tvaCode: string;
  readonly tvaRate: Decimal;
  /** R2(quantity × price), before any discount. */
  readonly gross: Decimal;
  readonly discount: Decimal;
  /** Net before the document discount. */
  readonly net: Decimal;
  readonly documentDiscountShare: Decimal;
  /** Final net HT of the line. */
  readonly ht: Decimal;
}

export interface TvaAmounts {
  readonly tvaCode: string;
  readonly rate: Decimal;
  readonly isExempt: boolean;
  readonly base: Decimal;
  readonly tva: Decimal;
}

export interface DocumentAmounts {
  readonly lines: readonly LineAmounts[];
  /** One row per TVA code, highest rate first. */
  readonly taxes: readonly TvaAmounts[];
  readonly gross: Decimal;
  readonly lineDiscount: Decimal;
  readonly documentDiscount: Decimal;
  readonly ht: Decimal;
  readonly tva: Decimal;
  readonly ttc: Decimal;
}

export type DocumentDiscount =
  | { readonly rate: Amount }
  | { readonly amount: Amount }
  /**
   * What comes off each line, by line number: a facture récapitulative keeps the discount of each
   * BL on its own lines. Never more than the line.
   */
  | { readonly shares: ReadonlyMap<number, Amount> };

const HUNDRED = new Decimal(100);

function percentage(value: Amount): Decimal {
  const rate = D(value);
  if (rate.lt(0) || rate.gt(100)) throw new FiscalError('DISCOUNT_OUT_OF_RANGE');
  return rate;
}

/**
 * Shares an amount over parts in proportion, rounded down to the centime. The leftover
 * centimes go one by one to the largest remainders, then to the first line on a tie.
 * Everything is a whole number of centimes, so no remainder is ever rounded.
 */
export function shareInProportion(total: Amount, parts: readonly Amount[]): Decimal[] {
  const cents = (value: Amount) => {
    const exact = D(value).times(HUNDRED);
    if (!exact.isInteger() || exact.isNeg()) throw new FiscalError('NOT_WHOLE_CENTIMES');
    return exact;
  };
  const toShare = cents(total);
  const weights = parts.map(cents);
  const whole = sum(weights);
  if (toShare.isZero()) return parts.map(() => ZERO);
  if (toShare.gt(whole)) throw new FiscalError('DISCOUNT_ABOVE_TOTAL');

  const rows = weights.map((weight, index) => {
    const product = toShare.times(weight);
    return { index, cents: product.divToInt(whole), remainder: product.mod(whole) };
  });
  const leftover = toShare.minus(sum(rows.map((r) => r.cents)));
  const lucky = new Set(
    [...rows]
      .sort((a, b) => b.remainder.cmp(a.remainder) || a.index - b.index)
      .filter((_, position) => leftover.gt(position))
      .map((r) => r.index),
  );
  return rows.map((r) => r.cents.plus(lucky.has(r.index) ? 1 : 0).div(HUNDRED));
}

/** TVA of each code: rounded once on that code's whole base, never per line. */
export function tvaByCode(
  content: RulesetContent,
  lines: readonly { readonly tvaCode: string; readonly ht: Decimal }[],
): TvaAmounts[] {
  return [...new Set(lines.map((l) => l.tvaCode))]
    .map((tvaCode) => {
      const legal = tvaRate(content, tvaCode);
      const rate = D(legal.rate);
      const base = sum(lines.filter((l) => l.tvaCode === tvaCode).map((l) => l.ht));
      const tva = roundMoney(base.times(rate).div(HUNDRED));
      return { tvaCode, rate, isExempt: legal.isExempt, base, tva };
    })
    .sort((a, b) => b.rate.cmp(a.rate) || (a.tvaCode < b.tvaCode ? -1 : 1));
}

function lineBeforeDocument(line: LineInput) {
  const quantity = D(line.quantity);
  const unitPrice = D(line.unitPrice);
  if (quantity.lte(0)) throw new FiscalError('QUANTITY_NOT_POSITIVE', { line: `${line.lineNo}` });
  if (unitPrice.lt(0)) throw new FiscalError('PRICE_NEGATIVE', { line: `${line.lineNo}` });
  const exact = quantity.times(unitPrice);
  const kept = (line.discounts ?? []).reduce<Decimal>(
    (factor, d) => factor.times(HUNDRED.minus(percentage(d)).div(HUNDRED)),
    new Decimal(line.isFree ? 0 : 1),
  );
  const gross = roundMoney(exact);
  const net = roundMoney(exact.times(kept));
  return { gross, net, discount: gross.minus(net) };
}

export function computeDocument(
  content: RulesetContent,
  input: { readonly lines: readonly LineInput[]; readonly discount?: DocumentDiscount | undefined },
): DocumentAmounts {
  const ordered = [...input.lines].sort((a, b) => a.lineNo - b.lineNo);
  if (new Set(ordered.map((l) => l.lineNo)).size !== ordered.length) {
    throw new FiscalError('LINE_NO_DUPLICATE');
  }
  const priced = ordered.map((line) => ({ line, ...lineBeforeDocument(line) }));
  const net = sum(priced.map((p) => p.net));

  const { discount } = input;
  const spread = (amount: Decimal) => {
    if (amount.lt(0)) throw new FiscalError('DISCOUNT_OUT_OF_RANGE');
    return shareInProportion(
      amount,
      priced.map((p) => p.net),
    );
  };
  let shares: readonly Decimal[] = [];
  if (discount && 'shares' in discount) {
    shares = priced.map((p) => {
      const share = roundMoney(D(discount.shares.get(p.line.lineNo) ?? ZERO));
      if (share.lt(0)) throw new FiscalError('DISCOUNT_OUT_OF_RANGE');
      return Decimal.min(share, p.net);
    });
  } else if (discount && 'rate' in discount) {
    shares = spread(roundMoney(net.times(percentage(discount.rate)).div(HUNDRED)));
  } else if (discount) {
    shares = spread(D(discount.amount));
  }

  const lines = priced.map((p, index): LineAmounts => {
    const share = shares[index] ?? ZERO;
    return {
      lineNo: p.line.lineNo,
      tvaCode: p.line.tvaCode,
      tvaRate: D(tvaRate(content, p.line.tvaCode).rate),
      gross: p.gross,
      discount: p.discount,
      net: p.net,
      documentDiscountShare: share,
      ht: p.net.minus(share),
    };
  });
  const taxes = tvaByCode(content, lines);
  const ht = sum(lines.map((l) => l.ht));
  const tva = sum(taxes.map((t) => t.tva));
  return {
    lines,
    taxes,
    gross: sum(lines.map((l) => l.gross)),
    lineDiscount: sum(lines.map((l) => l.discount)),
    documentDiscount: sum(shares),
    ht,
    tva,
    ttc: ht.plus(tva),
  };
}

/**
 * TVA of one rate shared over the days it fell due, for a facture récapitulative whose BLs
 * were delivered on several days. The parts add up to the TVA printed on the invoice.
 */
export function tvaOverDays(rate: Amount, bases: readonly Amount[]): Decimal[] {
  let base = ZERO;
  let given = ZERO;
  return bases.map((b) => {
    base = base.plus(D(b));
    const part = roundMoney(base.times(rate).div(HUNDRED)).minus(given);
    given = given.plus(part);
    return part;
  });
}
