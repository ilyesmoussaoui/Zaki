import { describe, expect, it } from 'vitest';
import { priceLine, type PromotionRule } from './pricing.js';

const factors = new Map([
  ['piece', '1'],
  ['fardeau', '6'],
  ['carton', '24'],
]);
const steps = [
  { minQuantity: '10', unitPriceHt: '690.0000', discountRate: '0', priceListItemId: 's10' },
  { minQuantity: '1', unitPriceHt: '705.0000', discountRate: '0', priceListItemId: 's1' },
  { minQuantity: '50', unitPriceHt: '690.0000', discountRate: '2', priceListItemId: 's50' },
];
const rule = (over: Partial<PromotionRule>): PromotionRule => ({
  id: 'p',
  kind: 'FREE_UNITS',
  productId: 'soda',
  packagingId: 'fardeau',
  buyQuantity: '10',
  freeProductId: null,
  freePackagingId: null,
  freeQuantity: '1',
  discountValue: null,
  isRepeatable: true,
  ...over,
});
const price = (quantity: string, promotions: PromotionRule[] = [], packagingId = 'fardeau') => {
  const p = priceLine({
    sold: { productId: 'soda', packagingId, quantity },
    steps,
    promotions,
    factors,
  });
  return (
    p && {
      unit: p.unitPriceHt.toFixed(4),
      discount: p.discountRate.toFixed(4),
      item: p.priceListItemId,
      free: p.freeGoods.map((f) => `${f.quantity.toFixed()} ${f.productId} ${f.packagingId}`),
    }
  );
};

describe('a price', () => {
  it.each([
    ['1', '705.0000', '0.0000', 's1'],
    ['9.9999', '705.0000', '0.0000', 's1'],
    ['10', '690.0000', '0.0000', 's10'],
    ['50', '690.0000', '2.0000', 's50'],
  ])('for %s takes the last quantity step reached', (quantity, unit, discount, item) => {
    expect(price(quantity)).toEqual({ unit, discount, item, free: [] });
  });

  it('is absent below the first step', () => {
    expect(price('0.5')).toBeNull();
  });

  it('gives 1 free for 10, 2 for 20, and nothing for 9', () => {
    const promo = [rule({})];
    expect(price('9', promo)?.free).toEqual([]);
    expect(price('10', promo)?.free).toEqual(['1 soda fardeau']);
    expect(price('29', promo)?.free).toEqual(['2 soda fardeau']);
    expect(price('29', [rule({ isRepeatable: false })])?.free).toEqual(['1 soda fardeau']);
  });

  it('counts in the packaging of the rule, whatever was sold', () => {
    // 3 cartons of 24 are 12 fardeaux of 6.
    expect(price('3', [rule({})], 'carton')?.free).toEqual(['1 soda fardeau']);
    // A rule in base units, giving another product.
    const pieces = rule({
      packagingId: null,
      buyQuantity: '60',
      freeProductId: 'glass',
      freePackagingId: 'piece',
    });
    expect(price('10', [pieces])?.free).toEqual(['1 glass piece']);
  });

  it('combines a percentage with the discount of the list', () => {
    const promo = rule({ kind: 'PERCENT_DISCOUNT', freeQuantity: null, discountValue: '5' });
    // 0,98 × 0,95 = 0,931
    expect(price('50', [promo])).toMatchObject({ unit: '690.0000', discount: '6.9000' });
  });

  it('takes dinars off each counted unit, and never goes below zero', () => {
    const promo = rule({ kind: 'AMOUNT_DISCOUNT', freeQuantity: null, discountValue: '15' });
    expect(price('10', [promo])).toMatchObject({ unit: '675.0000' });
    expect(price('3', [promo], 'carton')).toMatchObject({ unit: '645.0000' });
    expect(price('10', [{ ...promo, discountValue: '9000' }])).toMatchObject({ unit: '0.0000' });
  });

  it('applies the most demanding of several rules', () => {
    const five = rule({ id: 'a', kind: 'PERCENT_DISCOUNT', discountValue: '5' });
    const ten = rule({ id: 'b', kind: 'PERCENT_DISCOUNT', discountValue: '10', buyQuantity: '20' });
    expect(price('10', [ten, five])).toMatchObject({ discount: '5.0000' });
    expect(price('20', [five, ten])).toMatchObject({ discount: '10.0000' });
  });
});
