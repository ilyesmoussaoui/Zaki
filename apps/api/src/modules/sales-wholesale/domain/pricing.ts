import { D, max, text4, ZERO, type Money } from './money.js';

/** A line as it is sold, with the price that nobody needs permission for. */
export interface OfferedLine {
  readonly lineNo: number;
  /** For one base unit, after the line's own discount. */
  readonly unitNet: Money;
  /** From the client's tariff, or agreed on the earlier document. Null: nothing to compare with. */
  readonly expected: Money | null;
}

/** Lines whose price is not the expected one. A higher price needs permission as well. */
export const changedPrices = (lines: readonly OfferedLine[]): OfferedLine[] =>
  // Compared as they are printed: a third of a carton has no exact price.
  lines.filter((line) => line.expected && !close(line.unitNet, line.expected));

const TOLERANCE = D('0.0001');
const close = (a: Money, b: Money) => a.minus(b).abs().lte(TOLERANCE);

/** For one base unit, after the discount of the line. */
export const unitNet = (line: {
  readonly unitPriceHt: Money;
  readonly discountRate: Money;
  readonly packagingQuantity: Money;
  readonly quantity: Money;
}): Money =>
  line.unitPriceHt
    .times(D('100').minus(line.discountRate))
    .div(100)
    .times(line.packagingQuantity)
    .div(line.quantity);

export interface Discounted {
  readonly totalHt: Money;
  readonly globalDiscountAmount: Money;
}
/** The part of the goods' value that the discount on the whole document takes away. */
const share = ({ totalHt, globalDiscountAmount }: Discounted): Money =>
  globalDiscountAmount.eq(ZERO)
    ? ZERO
    : globalDiscountAmount.div(totalHt.plus(globalDiscountAmount));

/**
 * Whether a document gives more discount on the whole than the documents it comes from. It
 * lowers every price, so it needs the same permission as one lower price.
 */
export const discountsMore = (document: Discounted, sources: readonly Discounted[]): boolean =>
  share(document).gt(sources.map(share).reduce(max, ZERO).plus(TOLERANCE));

/** What a supervisor sees and approves. One approval covers every line it names. */
export const priceFacts = (
  lines: readonly OfferedLine[],
  totalTtc: Money,
): {
  lineNo: string;
  unitPriceHt: string;
  resolvedPriceHt: string;
  lines: string;
  totalTtc: string;
} => {
  const [first] = lines;
  return {
    lineNo: first ? `${first.lineNo}` : '-',
    unitPriceHt: first ? text4(first.unitNet) : '-',
    resolvedPriceHt: first?.expected ? text4(first.expected) : '-',
    lines: lines.map((line) => line.lineNo).join(','),
    totalTtc: text4(totalTtc),
  };
};
