import type { CustomFieldType, CustomFieldValue } from '@zaki/contracts';
import { describe, expect, it } from 'vitest';
import { checkValue, freeKey, keyFrom, mergeValues, type FieldDefinition } from './fields.js';
import { freezeValues } from './printed-value.js';

const field = (type: CustomFieldType, more: Partial<FieldDefinition> = {}): FieldDefinition => ({
  key: 'f',
  type,
  labelFr: 'Champ',
  labelAr: 'حقل',
  options: [
    { value: 'froid', labelFr: 'Froid', labelAr: 'بارد' },
    { value: 'sec', labelFr: 'Sec', labelAr: 'جاف' },
  ],
  rules: { min: null, max: null, maxLength: null },
  isRequired: false,
  defaultValue: null,
  ...more,
});
const bounds = { min: '0', max: '99999999999999.5', maxLength: null };

describe('one value', () => {
  it.each<[CustomFieldType, CustomFieldValue, CustomFieldValue]>([
    ['TEXT', '  Lot A ', 'Lot A'],
    ['TEXT', '   ', null],
    ['INTEGER', '007', '7'],
    ['DECIMAL', '12.50', '12.5'],
    ['BOOLEAN', false, false],
    ['DATE', '2027-02-28', '2027-02-28'],
    ['SELECT', 'froid', 'froid'],
    ['MULTI_SELECT', ['sec', 'froid', 'sec'], ['sec', 'froid']],
    ['MULTI_SELECT', [], null],
    ['DATE', '', null],
  ])('%s keeps %j as %j', (type, input, value) => {
    expect(checkValue(field(type), input)).toEqual({ value });
  });

  it.each<[CustomFieldType, CustomFieldValue, string]>([
    ['TEXT', 'x'.repeat(241), 'too_long'],
    ['TEXT', true, 'invalid'],
    ['INTEGER', '1.5', 'invalid'],
    ['INTEGER', '1e3', 'invalid'],
    ['DECIMAL', '12,5', 'invalid'],
    ['DECIMAL', '-0.0001', 'too_small'],
    // One step above the limit: a float would round it away.
    ['DECIMAL', '99999999999999.5001', 'too_large'],
    ['BOOLEAN', 'true', 'invalid'],
    ['DATE', '2027-02-29', 'invalid'],
    ['SELECT', 'chaud', 'unknown_choice'],
    ['MULTI_SELECT', ['sec', 'chaud'], 'unknown_choice'],
    ['MULTI_SELECT', 'sec', 'invalid'],
  ])('%s refuses %j: %s', (type, input, problem) => {
    const rules = type === 'DECIMAL' ? { rules: bounds } : {};
    expect(checkValue(field(type, rules), input)).toEqual({ problem });
  });

  it('keeps a choice that was removed since, only where it is in use', () => {
    expect(checkValue(field('SELECT'), 'chaud', 'chaud')).toEqual({ value: 'chaud' });
    expect(checkValue(field('MULTI_SELECT'), ['chaud', 'sec'], ['chaud'])).toEqual({
      value: ['chaud', 'sec'],
    });
  });
});

describe('a record', () => {
  const definitions = [
    field('TEXT', { key: 'quai', isRequired: true }),
    field('BOOLEAN', { key: 'fragile', isRequired: true }),
  ];

  it('merges, empties and keeps the values of retired fields', () => {
    const before = { quai: 'A', fragile: false, retired: 'old' };
    expect(mergeValues(definitions, before, { quai: 'B' }, { allowMissing: false })).toEqual({
      values: { quai: 'B', fragile: false, retired: 'old' },
      problems: [],
    });
    expect(mergeValues(definitions, before, { quai: null }, { allowMissing: true }).values).toEqual(
      { fragile: false, retired: 'old' },
    );
  });

  it('starts with the proposed values, unless they were emptied', () => {
    const proposing = [field('TEXT', { key: 'quai', defaultValue: 'A' })];
    const start = (input: Record<string, null>) =>
      mergeValues(proposing, null, input, { allowMissing: false }).values;
    expect(start({})).toEqual({ quai: 'A' });
    expect(start({ quai: null })).toEqual({});
  });

  it('names each problem once', () => {
    const { problems } = mergeValues(
      definitions,
      { retired: 'old' },
      { quai: 'x'.repeat(300), retired: 'new', other: 'x' },
      { allowMissing: false },
    );
    expect(problems).toEqual([
      { key: 'quai', problem: 'too_long' },
      { key: 'retired', problem: 'unknown_field' },
      { key: 'other', problem: 'unknown_field' },
      { key: 'fragile', problem: 'required' },
    ]);
  });

  it('freezes what people read, in both languages', () => {
    expect(
      freezeValues(
        [field('MULTI_SELECT', { key: 'rayons' }), field('DATE', { key: 'jour' }), field('TEXT')],
        { rayons: ['froid', 'sec'], jour: '2027-02-11' },
      ).map(({ key, fr, ar }) => [key, fr, ar]),
    ).toEqual([
      ['rayons', 'Froid, Sec', 'بارد، جاف'],
      ['jour', '11/02/2027', '11/02/2027'],
    ]);
  });
});

it('makes keys from French labels', () => {
  expect(keyFrom('Code tournée n° 2')).toBe('code_tournee_n_2');
  expect(keyFrom('2e étage')).toBe('e_etage');
  expect(keyFrom('عنوان')).toBe('champ');
  expect(freeKey('quai', new Set(['quai', 'quai_2']))).toBe('quai_3');
});
