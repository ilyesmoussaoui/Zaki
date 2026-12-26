import type { portal } from '@zaki/contracts';
import type { z } from 'zod';
import type { ShelfProduct, Tariff } from '../../catalog-colisage/index.js';
import { D, ONE, round2, text4 } from '../../catalog-colisage/index.js';

type Availability = z.input<typeof portal.portalAvailability>;
type Packaging = z.input<typeof portal.portalPackaging>;
type Offer = z.input<typeof portal.portalOffer>;

/** Less than one packaging, as usually sold, is not worth coming for. */
export function availabilityOf(product: ShelfProduct, available: string): Availability {
  const left = D(available);
  if (left.lte(0)) return 'OUT';
  const usual = product.packagings.find((packaging) => packaging.isDefault);
  const enough = usual === undefined || left.gte(D(usual.factor));
  return enough && left.gt(D(product.minStock)) ? 'AVAILABLE' : 'LOW';
}

/**
 * Prices of one packaging, discount taken off. Rounded for the eye only: an order is worked out
 * from the full figures, line by line.
 */
export function pricesOf(
  steps: Tariff['prices'][number]['steps'],
  tvaRate: string,
): Packaging['prices'] {
  const withTva = D(tvaRate).div(100).plus(ONE);
  return steps.map((step) => {
    const net = D(step.unitPriceHt)
      .times(D('100').minus(D(step.discountRate)))
      .div(100);
    return {
      from: step.minQuantity,
      unitHt: text4(round2(net)),
      unitTtc: text4(round2(net.times(withTva))),
    };
  });
}

type Named = Pick<ShelfProduct, 'id' | 'nameFr' | 'nameAr' | 'packagings'>;

const base = (product: Named) =>
  product.packagings.find((packaging) => D(packaging.factor).eq(ONE)) ?? product.packagings[0];
const labelsOf = (product: Named, packagingId: string | null) => {
  const found = product.packagings.find((packaging) => packaging.id === packagingId);
  const { labelFr = '', labelAr = null } = found ?? base(product) ?? {};
  return { label: labelFr, labelAr };
};

/** `gifts` holds the products that are given for others. One that is unknown is not promised. */
export function offersOf(
  product: Named,
  promotions: Tariff['promotions'],
  gifts: ReadonlyMap<string, Named>,
): Offer[] {
  return promotions
    .filter((promotion) => promotion.productId === product.id)
    .flatMap((promotion): Offer[] => {
      const counted = labelsOf(product, promotion.packagingId);
      const buy = {
        buy: promotion.buyQuantity,
        buyLabel: counted.label,
        buyLabelAr: counted.labelAr,
      };
      if (promotion.kind !== 'FREE_UNITS') {
        const value = promotion.discountValue;
        if (value === null) return [];
        const isRate = promotion.kind === 'PERCENT_DISCOUNT';
        return [
          { kind: 'DISCOUNT', ...buy, rate: isRate ? value : null, amount: isRate ? null : value },
        ];
      }
      const { freeProductId, freeQuantity, freePackagingId } = promotion;
      const isOther = freeProductId !== null && freeProductId !== product.id;
      const given = isOther ? gifts.get(freeProductId) : product;
      if (!given || freeQuantity === null) return [];
      const free = labelsOf(given, freePackagingId);
      return [
        {
          kind: 'FREE_UNITS',
          ...buy,
          free: freeQuantity,
          freeLabel: free.label,
          freeLabelAr: free.labelAr,
          gift: isOther ? { name: given.nameFr, nameAr: given.nameAr } : null,
        },
      ];
    });
}
