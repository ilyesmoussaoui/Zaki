import type { Tariff, TourClient, TourPackaging, TourProduct } from '@zaki/contracts';
import {
  computeDocument,
  D,
  priceLine,
  stampDutyOnCash,
  sum,
  toAmount,
  ZERO,
  type Amount,
  type Decimal,
  type DocumentAmounts,
  type LegalRuleset,
} from '@zaki/fiscal-engine';
import type { CartLine, StockRow } from './records.js';

/** What the driver sees while typing and what is sold. One computation for both. */
export interface QuoteLine {
  readonly product: TourProduct;
  readonly packaging: TourPackaging;
  /** Packagings. */
  readonly quantity: Amount;
  /** Base units. */
  readonly base: Decimal;
  readonly unitPriceHt: Decimal;
  readonly discountRate: Decimal;
  readonly priceListItemId: string | null;
  readonly promotionId: string | null;
  readonly isFree: boolean;
  readonly ht: Decimal;
  readonly tvaRate: Decimal;
}

export interface Quote {
  readonly lines: readonly QuoteLine[];
  readonly amounts: DocumentAmounts | null;
  readonly ttc: Decimal;
  /** Duty due if the whole amount is paid in cash now. */
  readonly stampIfCash: Decimal;
  /** What stops the sale, line by line. */
  readonly problems: readonly {
    readonly productId: string;
    readonly packagingId: string;
    readonly code: 'PRICE_MISSING' | 'STOCK_SHORT' | 'AMOUNT_INVALID';
  }[];
}

export interface Allocation {
  readonly stock: StockRow;
  /** Base units. */
  readonly quantity: Decimal;
}

export interface QuoteInput {
  readonly lines: readonly CartLine[];
  readonly products: ReadonlyMap<string, TourProduct>;
  readonly tariff: Tariff | undefined;
  readonly ruleset: LegalRuleset;
  readonly stock: readonly StockRow[];
  /** Null: expired lots may still be sold. */
  readonly blockExpiredOn: string | null;
}

/** Lots of one product, the one that expires first in front, without what may not be sold. */
export const sellable = (
  stock: readonly StockRow[],
  productId: string,
  blockExpiredOn: string | null,
): StockRow[] =>
  stock
    .filter(
      (s) =>
        s.productId === productId &&
        D(s.onHand).gt(0) &&
        (blockExpiredOn === null || s.expiryDate === null || s.expiryDate >= blockExpiredOn),
    )
    .sort(
      (a, b) =>
        (a.expiryDate ?? '9999').localeCompare(b.expiryDate ?? '9999') ||
        a.key.localeCompare(b.key),
    );

export const onHand = (
  stock: readonly StockRow[],
  productId: string,
  blockExpiredOn: string | null,
): Decimal => sum(sellable(stock, productId, blockExpiredOn).map((s) => s.onHand));

/** Takes goods lot by lot. `taken` remembers what earlier lines of the same sale took. */
export function allocate(
  lots: readonly StockRow[],
  quantity: Decimal,
  taken: Map<string, Decimal>,
): Allocation[] | null {
  let left = quantity;
  const found: Allocation[] = [];
  for (const stock of lots) {
    if (left.lte(0)) break;
    const free = D(stock.onHand).minus(taken.get(stock.key) ?? ZERO);
    if (free.lte(0)) continue;
    const part = free.lt(left) ? free : left;
    found.push({ stock, quantity: part });
    taken.set(stock.key, (taken.get(stock.key) ?? ZERO).plus(part));
    left = left.minus(part);
  }
  return left.gt(0) ? null : found;
}

export function quote(input: QuoteInput): Quote {
  const problems: Quote['problems'][number][] = [];
  const wanted: Omit<QuoteLine, 'ht' | 'tvaRate'>[] = [];
  for (const line of input.lines) {
    const product = input.products.get(line.productId);
    const packaging = product?.packagings.find((p) => p.id === line.packagingId);
    if (!product || !packaging || D(line.quantity).lte(0)) continue;
    const { productId, packagingId } = line;
    const base = D(line.quantity).times(packaging.factor);
    if (!product.allowsDecimals && !base.isInteger()) {
      problems.push({ productId, packagingId, code: 'AMOUNT_INVALID' });
      continue;
    }
    const price = priceLine({
      sold: line,
      steps: input.tariff?.prices.find((p) => p.packagingId === packagingId)?.steps ?? [],
      promotions: input.tariff?.promotions ?? [],
      factors: new Map(
        [...input.products.values()].flatMap((p) => p.packagings.map((k) => [k.id, k.factor])),
      ),
    });
    if (!price) {
      problems.push({ productId, packagingId, code: 'PRICE_MISSING' });
      continue;
    }
    wanted.push({
      product,
      packaging,
      quantity: line.quantity,
      base,
      unitPriceHt: price.unitPriceHt,
      discountRate: price.discountRate,
      priceListItemId: price.priceListItemId,
      promotionId: price.promotionId,
      isFree: false,
    });
    for (const gift of price.freeGoods) {
      const given = input.products.get(gift.productId);
      const pack = given?.packagings.find((p) => p.id === gift.packagingId);
      if (!given || !pack) continue;
      // A gift keeps its own price and a 100 % discount. Without a price of its own it shows zero.
      const own = priceLine({
        sold: { ...gift, quantity: gift.quantity },
        steps: input.tariff?.prices.find((p) => p.packagingId === pack.id)?.steps ?? [],
        promotions: [],
        factors: new Map(),
      });
      wanted.push({
        product: given,
        packaging: pack,
        quantity: gift.quantity,
        base: gift.quantity.times(pack.factor),
        unitPriceHt: own?.unitPriceHt ?? (pack.id === packagingId ? price.unitPriceHt : ZERO),
        discountRate: D('100'),
        priceListItemId: null,
        promotionId: gift.promotionId,
        isFree: true,
      });
    }
  }

  const taken = new Map<string, Decimal>();
  for (const line of wanted) {
    const lots = sellable(input.stock, line.product.id, input.blockExpiredOn);
    if (allocate(lots, line.base, taken) === null) {
      problems.push({
        productId: line.product.id,
        packagingId: line.packaging.id,
        code: 'STOCK_SHORT',
      });
    }
  }
  if (wanted.length === 0) {
    return { lines: [], amounts: null, ttc: ZERO, stampIfCash: ZERO, problems };
  }
  const amounts = computeDocument(input.ruleset, {
    lines: wanted.map((l, index) => ({
      lineNo: index + 1,
      quantity: l.quantity,
      unitPrice: l.unitPriceHt,
      discounts: l.isFree ? [] : [l.discountRate],
      isFree: l.isFree,
      tvaCode: l.product.tvaCode,
    })),
  });
  return {
    lines: wanted.map((l, index) => ({
      ...l,
      ht: amounts.lines[index]?.ht ?? ZERO,
      tvaRate: amounts.lines[index]?.tvaRate ?? ZERO,
    })),
    amounts,
    ttc: amounts.ttc,
    stampIfCash: stampDutyOnCash(input.ruleset, amounts.ttc).duty,
    problems,
  };
}

/** What the client may still owe, or null without a ceiling. */
export const creditLeft = (client: TourClient, exposure: string): Decimal | null =>
  client.creditLimit === null ? null : D(client.creditLimit).minus(exposure);

export const asAmount = (value: Amount): string => toAmount(value);
