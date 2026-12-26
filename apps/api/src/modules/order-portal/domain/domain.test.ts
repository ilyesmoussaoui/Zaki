import { portal } from '@zaki/contracts';
import { describe, expect, it } from 'vitest';
import type { ShelfProduct } from '../../catalog-colisage/index.js';
import { asConfirmed, asSent, type Asked } from './asked.js';
import { readLogin } from './login.js';
import { orderState } from './order-state.js';
import { availabilityOf, offersOf, pricesOf } from './shelf.js';

const product: ShelfProduct = {
  id: 'water',
  sku: 'EAU15',
  nameFr: 'Eau 1,5 L',
  nameAr: 'ماء',
  familyId: null,
  tvaCode: 'TVA19',
  minStock: '100.0000',
  allowsDecimals: false,
  packagings: [
    { id: 'b', labelFr: 'Bouteille', labelAr: 'قارورة', factor: '1.00000000', isDefault: false },
    { id: 'c', labelFr: 'Carton', labelAr: null, factor: '24.00000000', isDefault: true },
  ],
};

describe('a phone', () => {
  it.each([
    ['0550 12 34 56', '+213550123456'],
    ['+213 550-12-34-56', '+213550123456'],
    ['00213550123456', '+213550123456'],
    ['021.23.45.67', '+21321234567'],
    ['12', null],
    ['karim', null],
  ])('%s is kept as %s', (typed, kept) => {
    expect(portal.normalPhone(typed)).toBe(kept);
  });
  it('is not taken for an address', () => {
    expect(readLogin(' Karim@Epicerie.DZ ')).toEqual({ email: 'karim@epicerie.dz' });
    expect(readLogin('0550123456')).toEqual({ phone: '+213550123456' });
    expect(readLogin('karim')).toBeNull();
  });
});

describe('the shelf', () => {
  it.each([
    ['0.0000', 'OUT'],
    ['-5.0000', 'OUT'],
    ['12.0000', 'LOW'],
    ['100.0000', 'LOW'],
    ['101.0000', 'AVAILABLE'],
  ])('says %s in one word', (left, word) => {
    expect(availabilityOf(product, left)).toBe(word);
  });

  it('is low when less than the usual packaging is left', () => {
    expect(availabilityOf({ ...product, minStock: '0.0000' }, '23.0000')).toBe('LOW');
    expect(availabilityOf({ ...product, minStock: '0.0000' }, '24.0000')).toBe('AVAILABLE');
  });

  it('shows prices with the discount taken off', () => {
    const step = {
      minQuantity: '10.0000',
      unitPriceHt: '1200.0000',
      discountRate: '5.0000',
      priceListItemId: null,
    };
    expect(pricesOf([step], '19.0000')).toEqual([
      { from: '10.0000', unitHt: '1140.0000', unitTtc: '1356.6000' },
    ]);
  });

  it('spells an offer out, and promises nothing it cannot name', () => {
    const offer = {
      id: 'p',
      kind: 'FREE_UNITS' as const,
      productId: 'water',
      packagingId: 'c',
      buyQuantity: '10.0000',
      freeProductId: 'cup',
      freePackagingId: null,
      freeQuantity: '1.0000',
      discountValue: null,
      isRepeatable: true,
    };
    const cup = { ...product, id: 'cup', nameFr: 'Gobelets', nameAr: null };
    const [found] = offersOf(product, [offer], new Map([['cup', cup]]));
    expect(found).toMatchObject({
      kind: 'FREE_UNITS',
      buyLabel: 'Carton',
      freeLabel: 'Bouteille',
      gift: { name: 'Gobelets' },
    });
    expect(offersOf(product, [offer], new Map())).toEqual([]);
  });
});

describe('an order', () => {
  const line = {
    productId: 'water',
    packagingId: 'c',
    name: 'Eau',
    nameAr: null,
    packaging: 'Carton',
    packagingAr: null,
    quantity: '10.0000',
    isFree: false,
    unitPriceHt: '100.0000',
    discountRate: '0.0000',
    lineHt: '1000.0000',
  };
  const juice = { ...line, productId: 'juice', name: 'Jus' };
  const sent: Asked = { lines: [line, juice], deposits: '0.0000' };

  it('has the state of its BC', () => {
    const of = (status: 'DRAFT' | 'VALIDATED' | 'DISCARDED', isCancelled = false) =>
      orderState({ status, fulfilment: 'PARTIAL' }, isCancelled);
    expect([of('DRAFT'), of('VALIDATED'), of('DISCARDED'), of('DISCARDED', true)]).toEqual([
      'SENT',
      'PARTLY_DELIVERED',
      'REFUSED',
      'CANCELLED',
    ]);
  });

  it('shows what was sent until the office answers', () => {
    expect(asSent(sent, '2380.0000').totals).toEqual({
      ht: '2000.0000',
      tva: '380.0000',
      ttc: '2380.0000',
      deposits: '0.0000',
    });
  });

  it('then says what the office changed, added and left out', () => {
    const confirmed = (id: string, quantity: string) => ({
      ...line,
      productId: id,
      quantity,
      delivered: '0.0000',
    });
    const view = asConfirmed(
      { lines: [confirmed('water', '8.0000'), confirmed('tea', '1.0000')] },
      sent,
    );
    expect(view.lines.map((l) => [l.productId, l.asked])).toEqual([
      ['water', '10.0000'],
      ['tea', '0.0000'],
    ]);
    expect(view.removed.map((l) => l.productId)).toEqual(['juice']);
  });
});
