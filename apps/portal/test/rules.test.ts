import { directionOf } from '@zaki/i18n';
import { describe, expect, it } from 'vitest';
import type { CartLine, Packaging } from '../src/api.js';
import { MAX_LINES, merge, withQuantity } from '../src/cart.js';
import { messages } from '../src/messages.js';
import { isSamePlace, placeOf } from '../src/place.js';
import { monthStart } from '../src/screens/statement.js';
import { priceFor } from '../src/ui/product-row.js';

const line = (productId: string, quantity: string, packagingId = 'carton'): CartLine => ({
  productId,
  packagingId,
  quantity,
});

describe('the slip', () => {
  it('keeps one line for the same goods in the same packaging', () => {
    expect(merge([line('a', '2')], [line('a', '3'), line('a', '1', 'boite')])).toEqual([
      line('a', '5.0000'),
      line('a', '1', 'boite'),
    ]);
  });
  it('drops a line whose quantity is zero or empty', () => {
    const cart = [line('a', '2'), line('b', '1')];
    expect(withQuantity(cart, { ...line('a', ''), quantity: null })).toEqual([line('b', '1')]);
    expect(withQuantity(cart, line('a', '0.0000'))).toEqual([line('b', '1')]);
  });
  it('never grows past what one order may hold', () => {
    const many = Array.from({ length: MAX_LINES }, (_, index) => line(`p${index}`, '1'));
    expect(withQuantity(many, line('one more', '1'))).toHaveLength(MAX_LINES);
  });
});

describe('the price of a row', () => {
  const step = (from: string, unitHt: string) => ({ from, unitHt, unitTtc: unitHt });
  const packaging: Packaging = {
    id: 'p',
    label: 'Carton',
    labelAr: null,
    factor: '12.0000',
    isDefault: true,
    prices: [step('1.0000', '100.0000'), step('10.0000', '90.0000')],
  };
  it('is the last step reached', () => {
    expect(priceFor(packaging, '9')?.unitHt).toBe('100.0000');
    expect(priceFor(packaging, '10')?.unitHt).toBe('90.0000');
    expect(priceFor(packaging, null)?.unitHt).toBe('100.0000');
    expect(priceFor({ ...packaging, prices: [] }, '10')).toBeUndefined();
  });
});

describe('addresses', () => {
  it('reads a supplier and a company, and never mistakes a page for one', () => {
    expect(placeOf('/Tell-Negoce')).toEqual({ tenant: 'tell-negoce' });
    expect(placeOf('/tell-negoce/02')).toEqual({ tenant: 'tell-negoce', company: '02' });
    expect(placeOf('/c/commandes')).toBeNull();
    expect(placeOf('/c')).toBeNull();
    expect(placeOf('/')).toBeNull();
    // Half an escape, from a link cut in a message.
    expect(placeOf('/tell-negoce/%E0%A4')).toBeNull();
  });
  it('knows its own supplier, with or without the company', () => {
    const supplier = { tenant: 'tell', company: 'SUD' };
    expect(isSamePlace({ tenant: 'tell' }, supplier)).toBe(true);
    expect(isSamePlace({ tenant: 'tell', company: 'sud' }, supplier)).toBe(true);
    expect(isSamePlace({ tenant: 'tell', company: 'nord' }, supplier)).toBe(false);
    expect(isSamePlace({ tenant: 'other' }, supplier)).toBe(false);
  });
});

it('counts months back over the new year', () => {
  expect(monthStart('2027-01-31', 2)).toBe('2026-11-01');
  expect(monthStart('2026-12-26', 0)).toBe('2026-12-01');
});

it('says everything in Arabic too', () => {
  expect(Object.keys(messages.ar).sort()).toEqual(Object.keys(messages.fr).sort());
  expect(directionOf('ar')).toBe('rtl');
});
