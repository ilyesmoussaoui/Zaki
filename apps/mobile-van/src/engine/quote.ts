import type { Tariff, TourClient, TourPackaging, TourProduct } from '@zaki/contracts';
import {
  computeDocument,
  D,
  priceLine,
  resolvePrice,
  stampDutyOnCash,
  sum,
  ZERO,
  type Amount,
  type Decimal,
  type DocumentAmounts,
  type LegalRuleset,
  type PackagingFacts,
  type PriceSource,
  type PromotionOffer,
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
  readonly promotionId: string | null;
  readonly isFree: boolean;
  /** For free goods: index of the line that earned them. */
  readonly earnedBy: number | null;
  readonly discountAmount: Decimal;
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

/** The part of a tariff that concerns one product, in the engine's terms. */
function pricesOf(
  tariff: Tariff | undefined,
  product: TourProduct,
  products: ReadonlyMap<string, TourProduct>,
  /** The packaging that is sold. Its prices are worked out for it alone. */
  asked: string,
): { readonly sources: readonly PriceSource[]; readonly offers: readonly PromotionOffer[] } {
  const own = tariff?.products.find((p) => p.productId === product.id);
  const facts = (packagingId: string, of: TourProduct = product): PackagingFacts | null => {
    const packaging = of.packagings.find((p) => p.id === packagingId);
    return packaging ? { id: packaging.id, baseQuantity: D(packaging.factor) } : null;
  };
  return {
    sources: [
      {
        rule: 'BASE',
        priceListId: tariff?.id ?? '',
        rows: (own?.prices ?? []).flatMap((row) => {
          const packaging = row.packagingId === asked ? facts(asked) : null;
          return packaging
            ? [
                {
                  id: row.id ?? '',
                  packaging,
                  minQuantity: D(row.minQuantity),
                  unitPriceHt: D(row.unitPriceHt),
                  discountRate: D(row.discountRate),
                },
              ]
            : [];
        }),
      },
    ],
    offers: (own?.offers ?? []).flatMap((offer): PromotionOffer[] => {
      const counted = offer.countedPackagingId === null ? null : facts(offer.countedPackagingId);
      if (offer.countedPackagingId !== null && !counted) return [];
      const given = offer.free && products.get(offer.free.productId);
      const pack = offer.free && given ? facts(offer.free.packagingId, given) : null;
      return [
        {
          promotionId: offer.promotionId,
          kind: offer.kind,
          countedBase: counted?.baseQuantity ?? D('1'),
          buyQuantity: D(offer.buyQuantity),
          isRepeatable: offer.isRepeatable,
          discountValue: offer.discountValue === null ? null : D(offer.discountValue),
          free:
            offer.free && pack
              ? {
                  productId: offer.free.productId,
                  packagingId: offer.free.packagingId,
                  packagingBase: pack.baseQuantity,
                  quantity: D(offer.free.quantity),
                }
              : null,
        },
      ];
    }),
  };
}

type Wanted = Omit<QuoteLine, 'discountAmount' | 'ht' | 'tvaRate'>;

/** Price of one packaging for a client, for the list of products. */
export function shelfPrice(
  input: Pick<QuoteInput, 'tariff' | 'products'>,
  product: TourProduct,
  packaging: TourPackaging,
): Decimal | null {
  const { sources } = pricesOf(input.tariff, product, input.products, packaging.id);
  const asked = { id: packaging.id, baseQuantity: D(packaging.factor) };
  return resolvePrice(sources, asked, D('1'))?.unitPriceHt ?? null;
}

export function quote(input: QuoteInput): Quote {
  const problems: Quote['problems'][number][] = [];
  const wanted: Wanted[] = [];
  for (const line of input.lines) {
    const product = input.products.get(line.productId);
    const packaging = product?.packagings.find((p) => p.id === line.packagingId);
    if (!product || !packaging || D(line.quantity).lte(0)) continue;
    const { productId, packagingId } = line;
    const quantity = D(line.quantity);
    const base = quantity.times(packaging.factor);
    if (!product.allowsDecimals && !base.isInteger()) {
      problems.push({ productId, packagingId, code: 'AMOUNT_INVALID' });
      continue;
    }
    const price = priceLine({
      asked: { id: packagingId, baseQuantity: D(packaging.factor) },
      quantity,
      ...pricesOf(input.tariff, product, input.products, packaging.id),
      typed: {},
    });
    if (price.unitPriceHt === null) {
      problems.push({ productId, packagingId, code: 'PRICE_MISSING' });
      continue;
    }
    const earnedBy = wanted.length;
    wanted.push({
      product,
      packaging,
      quantity: line.quantity,
      base,
      unitPriceHt: price.unitPriceHt,
      discountRate: price.discountRate,
      promotionId: price.promotionId,
      isFree: false,
      earnedBy: null,
    });
    const gift = price.freeUnits;
    const given = gift && input.products.get(gift.productId);
    const pack = given?.packagings.find((p) => p.id === gift?.packagingId);
    if (!gift || !given || !pack) continue;
    // A gift keeps its own price and a 100 % discount, as decree 05-468 wants it shown.
    wanted.push({
      product: given,
      packaging: pack,
      quantity: gift.quantity,
      base: gift.baseQuantity,
      unitPriceHt: shelfPrice(input, given, pack) ?? ZERO,
      discountRate: D('100'),
      promotionId: gift.promotionId,
      isFree: true,
      earnedBy,
    });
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
      discountAmount: amounts.lines[index]?.discount ?? ZERO,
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
export const creditLeft = (
  client: Pick<TourClient, 'creditLimit'>,
  account: { readonly owed: string; readonly pendingInstruments: string },
): Decimal | null =>
  client.creditLimit === null
    ? null
    : D(client.creditLimit).minus(account.owed).minus(account.pendingInstruments);
