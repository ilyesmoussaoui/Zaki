import { describe, expect, it } from 'vitest';
import {
  add,
  compare,
  isNegative,
  multiply,
  quotient,
  round,
  share,
  subtract,
  sum,
} from '../src/decimal.js';

describe('decimal strings', () => {
  it('stays exact where floats do not', () => {
    expect(add('0.1', '0.2')).toBe('0.3000');
    expect(subtract('410000', '408685.50')).toBe('1314.5000');
    expect(sum(['99999999999999.99', '0.01'])).toBe('100000000000000.0000');
    expect(subtract('1', '1.0001')).toBe('-0.0001');
  });
  it('rounds half up, away from zero', () => {
    expect(round('2.345', 2)).toBe('2.3500');
    expect(round('-2.345', 2)).toBe('-2.3500');
    expect(multiply('3180', '0.98')).toBe('3116.4000');
    expect(quotient('1', '3')).toBe('0.3333');
  });
  it('compares by value, not by text', () => {
    expect(compare('9.5', '10')).toBe(-1);
    expect(compare('10.0', '10')).toBe(0);
    expect(isNegative('-0.0000')).toBe(false);
  });
  it('measures a bar', () => {
    expect(share('1840000', '2500000')).toBe(73.6);
    expect(share('5', '0')).toBe(100);
  });
});
