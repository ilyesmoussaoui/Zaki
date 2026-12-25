import { D, round4, roundMoney, ZERO, type Decimal } from './decimal.js';

/**
 * The price of a line, from what a price list and the promotions say. Pure, so the office and a
 * van without network give the client the same dinar.
 */
export type PriceRule = 'OVERRIDE' | 'CLIENT' | 'TIER' | 'BASE' | 'NONE';

export interface PackagingFacts {
  readonly id: string;
  readonly baseQuantity: Decimal;
}
/** One row of a price list: from this quantity on, one unit of this packaging costs that. */
export interface PriceRow {
  readonly id: string;
  readonly packaging: PackagingFacts;
  readonly minQuantity: Decimal;
  readonly unitPriceHt: Decimal;
  readonly discountRate: Decimal;
}
/** The rows of one list for one product. */
export interface PriceSource {
  readonly rule: Extract<PriceRule, 'CLIENT' | 'TIER' | 'BASE'>;
  readonly priceListId: string;
  readonly rows: readonly PriceRow[];
}
export interface ListPrice {
  readonly rule: PriceRule;
  readonly priceListId: string | null;
  readonly priceListItemId: string | null;
  readonly unitPriceHt: Decimal;
  readonly volumeDiscountRate: Decimal;
}

/**
 * First match wins, in the order of `sources`: negotiated price, the client's tier, base price.
 *
 * Inside a list, a row for the packaging asked for wins. Otherwise the price is converted from
 * another packaging, the nearest smaller one first: twelve cartons at the price of the pack are
 * priced correctly, while a pallet price must not leak down to a single bottle.
 */
export function resolvePrice(
  sources: readonly PriceSource[],
  asked: PackagingFacts,
  quantity: Decimal,
): ListPrice | null {
  for (const source of sources) {
    const row = bestRow(source.rows, asked, quantity);
    if (!row) continue;
    const factor = asked.baseQuantity.div(row.packaging.baseQuantity);
    return {
      rule: source.rule,
      priceListId: source.priceListId,
      priceListItemId: row.id,
      unitPriceHt:
        row.packaging.id === asked.id ? row.unitPriceHt : round4(row.unitPriceHt.mul(factor)),
      volumeDiscountRate: row.discountRate,
    };
  }
  return null;
}

function bestRow(
  rows: readonly PriceRow[],
  asked: PackagingFacts,
  quantity: Decimal,
): PriceRow | null {
  const base = quantity.mul(asked.baseQuantity);
  const distance = (p: PackagingFacts): readonly [number, Decimal] => {
    if (p.id === asked.id) return [0, ZERO];
    const gap = asked.baseQuantity.minus(p.baseQuantity);
    return gap.gte(0) ? [1, gap] : [2, gap.neg()];
  };
  const reached = rows.filter((row) => base.gte(row.minQuantity.mul(row.packaging.baseQuantity)));
  const [first] = [...reached].sort((a, b) => {
    const [groupA, gapA] = distance(a.packaging);
    const [groupB, gapB] = distance(b.packaging);
    return groupA - groupB || gapA.cmp(gapB) || b.minQuantity.cmp(a.minQuantity);
  });
  return first ?? null;
}

// Promotions ---------------------------------------------------------------------------

export type PromotionKind = 'FREE_UNITS' | 'PERCENT_DISCOUNT' | 'AMOUNT_DISCOUNT';

/** A rule already known to apply to this product, client and date. */
export interface PromotionOffer {
  readonly promotionId: string;
  readonly kind: PromotionKind;
  /** The packaging that is counted. One base unit when the rule names none. */
  readonly countedBase: Decimal;
  readonly buyQuantity: Decimal;
  readonly isRepeatable: boolean;
  readonly discountValue: Decimal | null;
  readonly free: {
    readonly productId: string;
    readonly packagingId: string;
    readonly packagingBase: Decimal;
    readonly quantity: Decimal;
  } | null;
}
export interface FreeUnits {
  readonly promotionId: string;
  readonly productId: string;
  readonly packagingId: string;
  readonly quantity: Decimal;
  readonly baseQuantity: Decimal;
}
export interface PricedLine {
  readonly rule: PriceRule;
  readonly priceListId: string | null;
  readonly priceListItemId: string | null;
  readonly unitPriceHt: Decimal | null;
  readonly volumeDiscountRate: Decimal;
  /** Everything together, in percent, as stored on the line. */
  readonly discountRate: Decimal;
  readonly promotionId: string | null;
  readonly lineHt: Decimal | null;
  readonly freeUnits: FreeUnits | null;
}

const ONE = D('1');
const HUNDRED = D('100');
const keepOf = (rate: Decimal) => ONE.minus(rate.div(HUNDRED));

/** Line net HT: the only place where a line is rounded (fiscal-dz.md, 5.1). */
export const lineNet = (quantity: Decimal, unitPriceHt: Decimal, discountRate: Decimal): Decimal =>
  roundMoney(quantity.mul(unitPriceHt).mul(keepOf(discountRate)));

export interface TypedByUser {
  readonly unitPriceHt?: Decimal | undefined;
  readonly discountRate?: Decimal | undefined;
}

/**
 * Price list, then volume discount, then the best promotion, then bonus goods. What the seller
 * typed replaces the price or the discount, and bonus goods still apply.
 */
export function priceLine(input: {
  readonly asked: PackagingFacts;
  readonly quantity: Decimal;
  readonly sources: readonly PriceSource[];
  readonly offers: readonly PromotionOffer[];
  readonly typed: TypedByUser;
}): PricedLine {
  const { asked, quantity, typed } = input;
  const list = resolvePrice(input.sources, asked, quantity);
  const unitPriceHt = typed.unitPriceHt ?? list?.unitPriceHt ?? null;
  const freeUnits = bestFreeUnits(input.offers, asked, quantity);
  // A typed price is final: a list discount computed for another price must not reduce it.
  const volumeDiscountRate =
    typed.unitPriceHt === undefined ? (list?.volumeDiscountRate ?? ZERO) : ZERO;
  const promo =
    unitPriceHt === null || typed.unitPriceHt !== undefined || typed.discountRate !== undefined
      ? null
      : bestDiscount(input.offers, asked, quantity, unitPriceHt);
  const discountRate =
    typed.discountRate ??
    round4(ONE.minus(keepOf(volumeDiscountRate).mul(keepOf(promo?.rate ?? ZERO))).mul(HUNDRED));
  return {
    rule: typed.unitPriceHt !== undefined ? 'OVERRIDE' : (list?.rule ?? 'NONE'),
    priceListId: typed.unitPriceHt === undefined ? (list?.priceListId ?? null) : null,
    priceListItemId: typed.unitPriceHt === undefined ? (list?.priceListItemId ?? null) : null,
    unitPriceHt,
    volumeDiscountRate,
    discountRate,
    promotionId: promo?.promotionId ?? freeUnits?.promotionId ?? null,
    lineHt: unitPriceHt === null ? null : lineNet(quantity, unitPriceHt, discountRate),
    freeUnits,
  };
}

/** How many times the rule's quantity was bought, whole times only. */
function timesReached(offer: PromotionOffer, asked: PackagingFacts, quantity: Decimal): Decimal {
  const counted = quantity.mul(asked.baseQuantity).div(offer.countedBase);
  const times = counted.div(offer.buyQuantity).floor();
  return offer.isRepeatable || times.lt(1) ? times : ONE;
}

/** Offers are not added up. The client gets the most generous one. */
function bestDiscount(
  offers: readonly PromotionOffer[],
  asked: PackagingFacts,
  quantity: Decimal,
  unitPriceHt: Decimal,
): { promotionId: string; rate: Decimal } | null {
  let best: { promotionId: string; rate: Decimal } | null = null;
  for (const offer of offers) {
    if (offer.kind === 'FREE_UNITS' || offer.discountValue === null) continue;
    if (timesReached(offer, asked, quantity).lt(1)) continue;
    const rate =
      offer.kind === 'PERCENT_DISCOUNT'
        ? offer.discountValue
        : unitPriceHt.isZero()
          ? ZERO
          : offer.discountValue
              .mul(asked.baseQuantity)
              .div(offer.countedBase)
              .div(unitPriceHt)
              .mul(HUNDRED);
    const capped = rate.gt(HUNDRED) ? HUNDRED : rate;
    if (best === null || capped.gt(best.rate)) {
      best = { promotionId: offer.promotionId, rate: capped };
    }
  }
  return best;
}

function bestFreeUnits(
  offers: readonly PromotionOffer[],
  asked: PackagingFacts,
  quantity: Decimal,
): FreeUnits | null {
  let best: FreeUnits | null = null;
  for (const offer of offers) {
    if (offer.kind !== 'FREE_UNITS' || !offer.free) continue;
    const times = timesReached(offer, asked, quantity);
    if (times.lt(1)) continue;
    const given = times.mul(offer.free.quantity);
    const baseQuantity = given.mul(offer.free.packagingBase);
    if (best === null || baseQuantity.gt(best.baseQuantity)) {
      const { productId, packagingId } = offer.free;
      const { promotionId } = offer;
      best = { promotionId, productId, packagingId, quantity: given, baseQuantity };
    }
  }
  return best;
}
