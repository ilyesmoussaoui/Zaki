import { describe, expect, it } from 'vitest';
import { dinars, heights, scaleOf, short, verdict } from './figures.js';

const n = '\u00a0';
const week = (...figures: string[]) =>
  figures.map((ttc, index) => ({ date: `2026-12-${String(index + 1).padStart(2, '0')}`, ttc }));

describe('figures read from across the room', () => {
  it.each([
    ['3842600.4000', `3${n}842${n}600`],
    ['999.5000', `1${n}000`],
    ['-1200.0000', `−1${n}200`],
    ['0.0000', '0'],
    ['99999999999999.9999', `100${n}000${n}000${n}000${n}000`],
  ])('rounds %s to whole dinars', (wire, shown) => {
    expect(dinars(wire)).toBe(shown);
  });

  it.each([
    ['3842600.0000', 'millions', 1, '3,8'],
    ['3842600.0000', 'millions', 2, '3,84'],
    ['49000.0000', 'millions', 1, '0,0'],
    ['-240000.0000', 'millions', 1, '−0,2'],
    ['3950000.0000', 'millions', 1, '4,0'],
    ['84320.5000', 'thousands', 1, '84'],
  ] as const)('shortens %s in %s', (wire, scale, places, shown) => {
    expect(short(wire, scale, places)).toBe(shown);
  });

  it('counts in thousands for a company that sells less than a million a day', () => {
    expect(scaleOf(week('84000', '999999.9999'))).toBe('thousands');
    expect(scaleOf(week('84000', '1000000'))).toBe('millions');
  });

  it('gives no height to a day of refunds or without sales', () => {
    expect(heights(week('-500', '0', '50', '100'))).toEqual([0, 0, 50, 100]);
    expect(heights(week('0', '0'))).toEqual([0, 0]);
  });
});

describe('how today compares', () => {
  it('is the best day only against days with sales', () => {
    expect(verdict(week('10', '90', '100'))).toEqual({ kind: 'best' });
    expect(verdict(week('0', '0', '100'))).toBeNull();
    expect(verdict(week('10', '90', '0'))).toBeNull();
  });

  it('is else compared with the same day last week', () => {
    const last = week('80', '500', '0', '0', '0', '0', '0', '100');
    expect(verdict(last)).toEqual({ kind: 'more', rate: `25${n}%`, date: '2026-12-01' });
    const less = week('200', '500', '0', '0', '0', '0', '0', '100');
    expect(verdict(less)).toMatchObject({ kind: 'less', rate: `50${n}%` });
    expect(verdict(week('100', '500', '0', '0', '0', '0', '0', '100'))).toBeNull();
  });
});
