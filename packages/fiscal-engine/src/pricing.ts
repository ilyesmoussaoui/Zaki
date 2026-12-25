import { D, Decimal, FiscalError, round4, ZERO, type Amount } from './decimal.js';

/**
 * From a resolved tariff to a price: SPEC.md, section 7. Which list and which promotions concern
 * a client is decided by the catalogue. What follows is the same sum in the office and on a van
 * without a network.
 */
export interface PriceStep {
  /** In units of the packaging. */
  readonly minQuantity: Amount;
  readonly unitPriceHt: Amount;
  /** Percent. */
  readonly discountRate: Amount;
  readonly priceListItemId: string | null;
}

export interface PromotionRule {
  readonly id: string;
  readonly kind: 'FREE_UNITS' | 'PERCENT_DISCOUNT' | 'AMOUNT_DISCOUNT';
  readonly productId: string;
  /** Packaging that is counted. Null: base units. */
  readonly packagingId: string | null;
  readonly buyQuantity: Amount;
  readonly freeProductId: string | null;
  readonly freePackagingId: string | null;
  readonly freeQuantity: Amount | null;
  /** Percent, or dinars off each unit of the counted packaging. */
  readonly discountValue: Amount | null;
  readonly isRepeatable: boolean;
}

export interface SoldQuantity {
  readonly productId: string;
  readonly packagingId: string;
  /** Number of packagings. */
  readonly quantity: Amount;
}

export interface LinePrice {
  /** For one unit of the packaging, before discount. */
  readonly unitPriceHt: Decimal;
  /** Percent, every discount combined. */
  readonly discountRate: Decimal;
  readonly priceListItemId: string | null;
  readonly promotionId: string | null;
  readonly freeGoods: readonly {
    readonly promotionId: string;
    readonly productId: string;
    readonly packagingId: string;
    readonly quantity: Decimal;
  }[];
}

/** The last step whose quantity is reached. Null when no price is defined for this quantity. */
export function priceStep<S extends PriceStep>(steps: readonly S[], quantity: Amount): S | null {
  const wanted = D(quantity);
  return steps.reduce<S | null>(
    (best, step) =>
      wanted.gte(step.minQuantity) && (!best || D(step.minQuantity).gt(best.minQuantity))
        ? step
        : best,
    null,
  );
}

/**
 * `factors` gives the base units of each packaging. When several discounts of one kind are
 * reached, the most demanding one applies, so buying more never costs more per unit.
 */
export function priceLine(input: {
  readonly sold: SoldQuantity;
  readonly steps: readonly PriceStep[];
  readonly promotions: readonly PromotionRule[];
  readonly factors: ReadonlyMap<string, Amount>;
}): LinePrice | null {
  const { sold, factors } = input;
  const step = priceStep(input.steps, sold.quantity);
  if (!step) return null;
  const factorOf = (packagingId: string | null): Decimal => {
    if (packagingId === null) return new Decimal(1);
    const factor = factors.get(packagingId);
    if (factor === undefined) throw new FiscalError('PACKAGING_UNKNOWN', { packagingId });
    return D(factor);
  };
  const base = D(sold.quantity).times(factorOf(sold.packagingId));
  const reached = input.promotions
    .filter((rule) => rule.productId === sold.productId)
    .map((rule) => ({ rule, counted: base.div(factorOf(rule.packagingId)) }))
    .filter(({ rule, counted }) => counted.gte(rule.buyQuantity));
  const strongest = (free: boolean) =>
    reached
      .filter(({ rule }) => (rule.kind === 'FREE_UNITS') === free)
      .reduce<(typeof reached)[number] | null>(
        (best, one) =>
          !best ||
          D(one.rule.buyQuantity)
            .times(factorOf(one.rule.packagingId))
            .gt(D(best.rule.buyQuantity).times(factorOf(best.rule.packagingId)))
            ? one
            : best,
        null,
      );

  let unitPriceHt = round4(step.unitPriceHt);
  let kept = new Decimal(100).minus(step.discountRate).div(100);
  const reduction = strongest(false);
  if (reduction?.rule.kind === 'PERCENT_DISCOUNT') {
    kept = kept.times(new Decimal(100).minus(reduction.rule.discountValue ?? ZERO).div(100));
  } else if (reduction) {
    const perUnit = D(reduction.rule.discountValue ?? ZERO)
      .times(factorOf(sold.packagingId))
      .div(factorOf(reduction.rule.packagingId));
    unitPriceHt = Decimal.max(ZERO, round4(unitPriceHt.minus(perUnit)));
  }

  const gift = strongest(true);
  const times =
    gift === null
      ? ZERO
      : gift.rule.isRepeatable
        ? gift.counted.divToInt(gift.rule.buyQuantity)
        : new Decimal(1);
  const freeGoods =
    gift?.rule.freeQuantity == null
      ? []
      : [
          {
            promotionId: gift.rule.id,
            productId: gift.rule.freeProductId ?? sold.productId,
            packagingId: gift.rule.freePackagingId ?? gift.rule.packagingId ?? sold.packagingId,
            quantity: times.times(gift.rule.freeQuantity),
          },
        ];
  return {
    unitPriceHt,
    discountRate: round4(new Decimal(100).minus(kept.times(100))),
    priceListItemId: step.priceListItemId,
    promotionId: reduction?.rule.id ?? null,
    freeGoods,
  };
}
