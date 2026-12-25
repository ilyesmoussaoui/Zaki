import { describe, expect, it } from 'vitest';
import { D, ZERO } from './decimal.js';
import { priceLine, type PriceSource, type PromotionOffer } from './pricing.js';

const bottle = { id: 'bottle', baseQuantity: D('1') };
const pack = { id: 'pack', baseQuantity: D('6') };
const carton = { id: 'carton', baseQuantity: D('24') };

const row = (packaging: typeof bottle, minQuantity: string, price: string, discount = '0') => ({
  id: `${packaging.id}-${minQuantity}`,
  packaging,
  minQuantity: D(minQuantity),
  unitPriceHt: D(price),
  discountRate: D(discount),
});
const source = (rule: PriceSource['rule'], ...rows: PriceSource['rows']): PriceSource => ({
  rule,
  priceListId: rule,
  rows,
});
const offer = (more: Partial<PromotionOffer>): PromotionOffer => ({
  promotionId: 'promo',
  kind: 'PERCENT_DISCOUNT',
  countedBase: carton.baseQuantity,
  buyQuantity: D('10'),
  isRepeatable: true,
  discountValue: null,
  free: null,
  ...more,
});
const price = (
  quantity: string,
  more: Partial<Parameters<typeof priceLine>[0]> = {},
  asked = carton,
) => {
  const line = priceLine({
    asked,
    quantity: D(quantity),
    sources: [],
    offers: [],
    typed: {},
    ...more,
  });
  return {
    rule: line.rule,
    price: line.unitPriceHt?.toFixed(4),
    discount: line.discountRate.toFixed(4),
    ht: line.lineHt?.toFixed(2),
    free: line.freeUnits?.quantity.toFixed(),
    promotion: line.promotionId,
  };
};

describe('which price applies', () => {
  const base = source('BASE', row(bottle, '1', '60'));
  const tier = source('TIER', row(pack, '1', '330'));
  const own = source('CLIENT', row(carton, '5', '1200'));

  it('prefers the negotiated price, then the tier, then the base price', () => {
    expect(price('5', { sources: [own, tier, base] })).toMatchObject({
      rule: 'CLIENT',
      price: '1200.0000',
    });
    // The negotiated price starts at five cartons.
    expect(price('4', { sources: [own, tier, base] })).toMatchObject({
      rule: 'TIER',
      price: '1320.0000',
    });
    expect(price('4', { sources: [base] })).toMatchObject({ rule: 'BASE', price: '1440.0000' });
    expect(price('4')).toEqual({
      rule: 'NONE',
      price: undefined,
      discount: '0.0000',
      ht: undefined,
      free: undefined,
      promotion: null,
    });
  });

  it('converts from the nearest smaller packaging before a larger one', () => {
    const list = source(
      'TIER',
      row(bottle, '1', '60'),
      row(pack, '1', '330'),
      row(carton, '1', '1000'),
    );
    expect(price('1', { sources: [list] }, pack).price).toBe('330.0000');
    const noPack = source('TIER', row(bottle, '1', '60'), row(carton, '1', '1000'));
    expect(price('1', { sources: [noPack] }, pack).price).toBe('360.0000');
  });

  it('applies the volume step reached, counted across packagings', () => {
    const list = source(
      'TIER',
      row(carton, '1', '1000'),
      row(carton, '10', '1000', '5'),
      row(carton, '50', '920', '5'),
    );
    expect(price('9', { sources: [list] }).ht).toBe('9000.00');
    expect(price('10', { sources: [list] })).toMatchObject({ discount: '5.0000', ht: '9500.00' });
    expect(price('50', { sources: [list] }).ht).toBe('43700.00');
  });
});

describe('promotions', () => {
  const sources = [source('BASE', row(carton, '1', '1000'))];
  const tenPlusOne = offer({
    kind: 'FREE_UNITS',
    free: { productId: 'p', packagingId: 'carton', packagingBase: D('24'), quantity: D('1') },
  });

  it.each([
    ['9', undefined],
    ['10', '1'],
    ['19', '1'],
    ['20', '2'],
    ['35', '3'],
  ])('gives one carton free for every ten: %s', (quantity, free) => {
    expect(price(quantity, { sources, offers: [tenPlusOne] }).free).toBe(free);
  });

  it('gives it once when the offer does not repeat', () => {
    const once = { ...tenPlusOne, isRepeatable: false };
    expect(price('35', { sources, offers: [once] }).free).toBe('1');
  });

  it('counts the same goods in any packaging', () => {
    expect(price('40', { sources, offers: [tenPlusOne] }, pack).free).toBe('1');
    expect(price('39', { sources, offers: [tenPlusOne] }, pack).free).toBeUndefined();
  });

  it('applies the best discount only, on top of the volume discount', () => {
    const volume = [source('BASE', row(carton, '1', '1000', '10'))];
    const offers = [
      offer({ promotionId: 'five', discountValue: D('5') }),
      offer({ promotionId: 'amount', kind: 'AMOUNT_DISCOUNT', discountValue: D('80') }),
    ];
    // 80 DA on 1000 is 8 %, better than 5 %. Then 0.9 × 0.92.
    expect(price('10', { sources: volume, offers })).toMatchObject({
      promotion: 'amount',
      discount: '17.2000',
      ht: '8280.00',
    });
  });

  it('never gives more than the whole price', () => {
    const offers = [offer({ kind: 'AMOUNT_DISCOUNT', discountValue: D('5000') })];
    expect(price('10', { sources, offers })).toMatchObject({ discount: '100.0000', ht: '0.00' });
  });
});

describe('what the seller typed', () => {
  const sources = [source('BASE', row(carton, '1', '1000', '10'))];
  const offers = [offer({ buyQuantity: D('1'), discountValue: D('5') })];
  it('replaces the price and its discounts', () => {
    expect(price('2', { sources, offers, typed: { unitPriceHt: D('950') } })).toMatchObject({
      rule: 'OVERRIDE',
      discount: '0.0000',
      ht: '1900.00',
    });
  });
  it('replaces the discount and keeps the list price', () => {
    expect(price('2', { sources, offers, typed: { discountRate: ZERO } })).toMatchObject({
      rule: 'BASE',
      ht: '2000.00',
      promotion: null,
    });
  });
});
