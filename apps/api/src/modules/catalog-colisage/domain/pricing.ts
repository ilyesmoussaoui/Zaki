import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { D, floor, ONE, round2, round4, ZERO, type Exact } from './decimal.js';

export type PriceRule = z.output<typeof api.priceRule>;

export interface PackagingFacts {
  readonly id: string;
  readonly baseQuantity: Exact;
}
/** One row of a price list: from this quantity on, one unit of this packaging costs that. */
export interface PriceRow {
  readonly packaging: PackagingFacts;
  readonly minQuantity: Exact;
  readonly unitPriceHt: Exact;
  readonly discountRate: Exact;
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
  readonly unitPriceHt: Exact;
  readonly volumeDiscountRate: Exact;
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
  quantity: Exact,
): ListPrice | null {
  for (const source of sources) {
    const row = bestRow(source.rows, asked, quantity);
    if (!row) continue;
    const factor = asked.baseQuantity.div(row.packaging.baseQuantity);
    return {
      rule: source.rule,
      priceListId: source.priceListId,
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
  quantity: Exact,
): PriceRow | null {
  const base = quantity.mul(asked.baseQuantity);
  const distance = (p: PackagingFacts): readonly [number, Exact] => {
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

export type PromotionKind = z.output<typeof api.promotionKind>;

/** A rule already known to apply to this product, client and date. */
export interface PromotionOffer {
  readonly promotionId: string;
  readonly kind: PromotionKind;
  /** The packaging that is counted. One base unit when the rule names none. */
  readonly countedBase: Exact;
  readonly buyQuantity: Exact;
  readonly isRepeatable: boolean;
  readonly discountValue: Exact | null;
  readonly free: {
    readonly productId: string;
    readonly packagingId: string;
    readonly packagingBase: Exact;
    readonly quantity: Exact;
  } | null;
}
export interface FreeUnits {
  readonly promotionId: string;
  readonly productId: string;
  readonly packagingId: string;
  readonly quantity: Exact;
  readonly baseQuantity: Exact;
}
export interface PricedLine {
  readonly rule: PriceRule;
  readonly priceListId: string | null;
  readonly unitPriceHt: Exact | null;
  readonly volumeDiscountRate: Exact;
  /** Everything together, in percent, as stored on the line. */
  readonly discountRate: Exact;
  readonly promotionId: string | null;
  readonly lineHt: Exact | null;
  readonly freeUnits: FreeUnits | null;
}

const HUNDRED = D('100');
const keepOf = (rate: Exact) => ONE.minus(rate.div(HUNDRED));

/** Line net HT: the only place where a line is rounded (fiscal-dz.md, 5.1). */
export const lineNet = (quantity: Exact, unitPriceHt: Exact, discountRate: Exact): Exact =>
  round2(quantity.mul(unitPriceHt).mul(keepOf(discountRate)));

export interface TypedByUser {
  readonly unitPriceHt?: Exact | undefined;
  readonly discountRate?: Exact | undefined;
}

/**
 * Price list, then volume discount, then the best promotion, then bonus goods. What the seller
 * typed replaces the price or the discount, and bonus goods still apply.
 */
export function priceLine(input: {
  readonly asked: PackagingFacts;
  readonly quantity: Exact;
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
    unitPriceHt,
    volumeDiscountRate,
    discountRate,
    promotionId: promo?.promotionId ?? freeUnits?.promotionId ?? null,
    lineHt: unitPriceHt === null ? null : lineNet(quantity, unitPriceHt, discountRate),
    freeUnits,
  };
}

/** How many times the rule's quantity was bought, whole times only. */
function timesReached(offer: PromotionOffer, asked: PackagingFacts, quantity: Exact): Exact {
  const counted = quantity.mul(asked.baseQuantity).div(offer.countedBase);
  const times = floor(counted.div(offer.buyQuantity));
  return offer.isRepeatable || times.lt(1) ? times : ONE;
}

/** Offers are not added up. The client gets the most generous one. */
function bestDiscount(
  offers: readonly PromotionOffer[],
  asked: PackagingFacts,
  quantity: Exact,
  unitPriceHt: Exact,
): { promotionId: string; rate: Exact } | null {
  let best: { promotionId: string; rate: Exact } | null = null;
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
  quantity: Exact,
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
