import { describe, expect, it } from 'vitest';
import {
  algiersDate,
  commonMessages,
  createTranslator,
  entitlementMessages,
  ownerMessages,
  surfaceMessages,
  formatAmount,
  formatCount,
  formatDate,
  formatInstant,
  formatLongDate,
  formatQuantity,
  formatRate,
  parseDateInput,
  parseDecimalInput,
} from './index.js';
import { findCatalogProblems } from './testing.js';

const n = '\u00a0';

describe('figures', () => {
  it.each([
    ['400671.5000', `400${n}671,50`],
    ['0.0000', '0,00'],
    ['-0.0000', '0,00'],
    ['-1250.5', `-1${n}250,50`],
    ['12.3456', '12,3456'],
    ['99999999999999.9999', `99${n}999${n}999${n}999${n}999,9999`],
  ])('formats the amount %s without a float', (wire, shown) => {
    expect(formatAmount(wire)).toBe(shown);
  });

  it('formats quantities, rates and counts', () => {
    expect(formatQuantity('12.5000')).toBe('12,5');
    expect(formatQuantity('240.0000')).toBe('240');
    expect(formatRate('19.0000')).toBe(`19${n}%`);
    expect(formatCount(20480)).toBe(`20${n}480`);
  });

  it('refuses a value that is not a decimal string', () => {
    expect(() => formatAmount('1e5')).toThrow(TypeError);
    expect(() => formatAmount('')).toThrow(TypeError);
  });

  it.each([
    [`1${n}250,5`, '1250.5'],
    ['1 250.50', '1250.50'],
    ['007', '7'],
    ['0,05', '0.05'],
    ['12,', '12'],
    ['', null],
    ['1,2,3', null],
    ['1.23456', null],
    ['abc', null],
  ])('reads %j as typed', (typed, wire) => {
    expect(parseDecimalInput(typed)).toBe(wire);
  });
});

describe('dates', () => {
  it('shows fiscal dates without a time zone and instants on Algiers time', () => {
    expect(formatDate('2027-03-01')).toBe('01/03/2027');
    expect(formatInstant('2026-12-31T23:30:00Z')).toBe('01/01/2027 00:30');
    expect(algiersDate('2026-12-31T23:30:00Z')).toBe('2027-01-01');
  });

  it('writes Algerian Arabic month names with Western digits', () => {
    expect(formatLongDate('2027-01-04', 'ar')).toContain('جانفي');
    expect(formatLongDate('2027-01-04', 'ar')).toMatch(/2027/);
    expect(formatLongDate('2027-01-04', 'fr')).toBe('lundi 4 janvier 2027');
  });
});

describe('translation', () => {
  const catalogs = {
    fr: {
      hello: 'Bonjour {name}',
      changes: { one: '{count} modification', other: '{count} modifications' },
      plain: 'Ventes',
    },
    ar: {
      hello: 'مرحبا {name}',
      changes: {
        zero: 'لا تعديلات',
        one: 'تعديل واحد',
        two: 'تعديلان',
        few: '{count} تعديلات',
        many: '{count} تعديلا',
        other: '{count} تعديل',
      },
      plain: 'المبيعات',
    },
  } as const;

  it('follows French and Arabic plural rules', () => {
    const fr = createTranslator(catalogs, 'fr');
    const ar = createTranslator(catalogs, 'ar');
    expect(fr('changes', { count: 1 })).toBe('1 modification');
    expect(fr('changes', { count: 4812 })).toBe(`4${n}812 modifications`);
    expect([0, 1, 2, 3, 11, 100].map((count) => ar('changes', { count }))).toEqual([
      'لا تعديلات',
      'تعديل واحد',
      'تعديلان',
      '\u20683\u2069 تعديلات',
      '\u206811\u2069 تعديلا',
      '\u2068100\u2069 تعديل',
    ]);
  });

  it('isolates a value whose direction differs from the sentence', () => {
    expect(createTranslator(catalogs, 'ar')('hello', { name: 'SARL Tell' })).toBe(
      'مرحبا \u2068SARL Tell\u2069',
    );
    expect(createTranslator(catalogs, 'fr')('hello', { name: 'كريم' })).toBe(
      'Bonjour \u2068كريم\u2069',
    );
  });

  it('falls back to French when English is missing', () => {
    expect(createTranslator(catalogs, 'en')('plain')).toBe('Ventes');
  });

  it('has the same keys and placeholders in French and Arabic', () => {
    expect(findCatalogProblems(commonMessages)).toEqual([]);
    expect(findCatalogProblems(entitlementMessages)).toEqual([]);
    expect(findCatalogProblems(surfaceMessages)).toEqual([]);
    expect(findCatalogProblems(ownerMessages)).toEqual([]);
  });
});

describe('parseDateInput', () => {
  it.each([
    ['25/12/2026', '2026-12-25'],
    ['1-2-27', '2027-02-01'],
    ['25122026', '2026-12-25'],
    ['251226', '2026-12-25'],
    ['3/1', '2027-01-03'],
    ['0301', '2027-01-03'],
    ['31/04/2027', null],
    ['12/25/2026', null],
    ['demain', null],
    ['', null],
  ])('reads %s', (typed, expected) => {
    expect(parseDateInput(typed, '2027-06-15')).toBe(expected);
  });
});

describe('sentences filled by the server', () => {
  const t = createTranslator(commonMessages, 'fr');

  it('writes amounts and dates the local way and never shows a placeholder', () => {
    const text = t.fromServer('errors.inventory.insufficient_stock', {
      sku: 'OIL-5L',
      warehouse: null,
      missing: '1250.5000',
    });
    expect(text).toContain(`il manque 1${n}250,5`);
    expect(text).toContain('OIL-5L au dépôt …');
    expect(t.fromServer('errors.inventory.warehouse_archived')).toBe('Le dépôt … est archivé.');
  });
});
