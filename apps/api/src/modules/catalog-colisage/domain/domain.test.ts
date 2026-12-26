import { describe, expect, it } from 'vitest';
import { fold, FOLD_FROM, foldPattern, FOLD_TO } from '../support.js';
import { barcodeSpellings, detectBarcodeType, isValidBarcode } from './barcode.js';
import { D, text4 } from './decimal.js';
import { ancestry, marginOf, minimumMargin } from './margin.js';
import { buildLadder, toBaseQuantity, type LevelInput } from './packaging.js';

const level = (name: LevelInput['level'], containsQuantity: string, more = {}): LevelInput => ({
  level: name,
  containsQuantity,
  isSalesDefault: false,
  isPurchaseDefault: false,
  ...more,
});
const piece = { allowsDecimals: false };
const kilo = { allowsDecimals: true };

describe('packagings', () => {
  it('multiplies each level by the one below it', () => {
    const ladder = buildLadder(
      [level('BASE', '1'), level('INNER', '6'), level('CARTON', '4'), level('PALLET', '60')],
      piece,
    );
    expect('levels' in ladder && ladder.levels.map((l) => l.baseQuantity)).toEqual([
      '1.00000000',
      '6.00000000',
      '24.00000000',
      '1440.00000000',
    ]);
  });

  it.each([
    [[level('INNER', '6')], 0, 'base_first'],
    [[level('BASE', '2')], 0, 'base_is_one'],
    [[level('BASE', '1'), level('PALLET', '9'), level('CARTON', '2')], 2, 'wrong_order'],
    [[level('BASE', '1'), level('INNER', '0')], 1, 'not_positive'],
    [[level('BASE', '1'), level('INNER', '2.5')], 1, 'not_whole'],
    [[level('BASE', '1'), level('INNER', '6'), level('INNER', '1')], 2, 'duplicate_level'],
  ])('refuses an impossible ladder (%#)', (levels, index, code) => {
    expect(buildLadder(levels, piece)).toMatchObject({ fault: { index, code } });
  });

  it('makes the base unit the default when nothing was chosen', () => {
    const ladder = buildLadder([level('BASE', '1'), level('CARTON', '12')], piece);
    expect(ladder).toMatchObject({
      levels: [{ isSalesDefault: true, isPurchaseDefault: true }, { isSalesDefault: false }],
    });
  });

  it('converts to base units, and refuses half a bottle', () => {
    const pack = { baseQuantity: D('6') };
    expect(toBaseQuantity(D('2.5'), pack, piece)?.toFixed()).toBe('15');
    expect(toBaseQuantity(D('2.51'), pack, piece)).toBeNull();
    expect(toBaseQuantity(D('3'), { baseQuantity: D('0.33333333') }, kilo)?.toFixed()).toBe('1');
  });
});

describe('barcodes', () => {
  it('knows the types by length and check digit', () => {
    expect(detectBarcodeType('6130001234562')).toBe(
      isValidBarcode('6130001234562', 'EAN13') ? 'EAN13' : 'INTERNAL',
    );
    expect(detectBarcodeType('4006381333931')).toBe('EAN13');
    expect(detectBarcodeType('4006381333932')).toBe('INTERNAL');
    expect(detectBarcodeType('036000291452')).toBe('UPCA');
    expect(detectBarcodeType('96385074')).toBe('EAN8');
    expect(detectBarcodeType('10012345678902')).toBe('ITF14');
    expect(detectBarcodeType('CART-12')).toBe('CODE128');
  });
  it('treats a UPC-A label and its 13-digit spelling as one', () => {
    expect(barcodeSpellings('036000291452')).toContain('0036000291452');
    expect(barcodeSpellings('0036000291452')).toContain('036000291452');
  });
});

describe('margins', () => {
  const margin = (lineHt: string | null, cost: string | null, minimum: string | null) =>
    marginOf({
      lineHt: lineHt === null ? null : D(lineHt),
      cost: cost === null ? null : D(cost),
      minimum: minimum === null ? null : D(minimum),
    });
  it('measures on cost, and compares before rounding', () => {
    expect(margin('125', '100', '25')).toMatchObject({ status: 'OK' });
    expect(margin('124.999999', '100', '25').status).toBe('BELOW_MINIMUM');
    expect(margin('99', '100', null)).toMatchObject({ status: 'BELOW_COST' });
    expect(text4(margin('99', '100', null).rate ?? D('0'))).toBe('-1.0000');
    expect(margin('99', null, '5').status).toBe('UNKNOWN');
  });
  it('takes the minimum of the nearest family that has one', () => {
    const tree = new Map([
      ['root', { parentId: null, minMarginRate: '10' }],
      ['mid', { parentId: 'root', minMarginRate: null }],
      ['loop', { parentId: 'loop', minMarginRate: null }],
    ]);
    expect(minimumMargin(null, 'mid', tree)?.toFixed()).toBe('10');
    expect(minimumMargin('3', 'mid', tree)?.toFixed()).toBe('3');
    expect(ancestry('loop', tree)).toEqual(['loop']);
  });
});

describe('text search', () => {
  it('folds accents, capitals and loose Arabic spellings', () => {
    expect([...FOLD_FROM]).toHaveLength([...FOLD_TO].length);
    expect(fold('Thé GLACÉ')).toBe('the glace');
    expect(fold('أحمد قهوة')).toBe('احمد قهوه');
  });
  it('searches with a pattern that accepts what folding would', () => {
    const found = (typed: string, name: string) =>
      new RegExp(foldPattern(typed), 'u').test(name.toLowerCase());
    expect(found('cafe', 'Café Bonal')).toBe(true);
    expect(found('CAFÉ', 'cafe bonal')).toBe(true);
    expect(found('احمد', 'أحمد')).toBe(true);
    expect(found('1.5', 'Eau 1.5 L')).toBe(true);
    expect(found('1.5', 'Eau 125 cl')).toBe(false);
    expect(found('a(b)[c]*', 'A(B)[C]*')).toBe(true);
  });
});
