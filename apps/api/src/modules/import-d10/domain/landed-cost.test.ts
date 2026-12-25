import { describe, expect, it } from 'vitest';
import { D } from '../../catalog-colisage/index.js';
import { settledDifference } from './exchange.js';
import { gap, inDinars, landedCost, share, total, type CostLine } from './landed-cost.js';

const line = (id: string, over: Partial<Record<keyof CostLine, string>> = {}): CostLine => ({
  id,
  quantity: D(over.quantity ?? '10'),
  value: D(over.value ?? '1000'),
  weight: over.weight ? D(over.weight) : null,
  volume: over.volume ? D(over.volume) : null,
});
const charge = (id: string, amount: string, key: 'VALUE' | 'WEIGHT' | 'VOLUME' | 'QUANTITY') => ({
  id,
  amount: D(amount),
  key,
});
const texts = (values: readonly { toFixed(places: number): string }[]) =>
  values.map((value) => value.toFixed(4));

describe('sharing an amount', () => {
  it('gives the lost centime to the heaviest line', () => {
    expect(texts(share(D('100'), [D('1'), D('1'), D('1')]))).toEqual([
      '33.3400',
      '33.3300',
      '33.3300',
    ]);
    expect(texts(share(D('0.05'), [D('1'), D('5')]))).toEqual(['0.0100', '0.0400']);
  });

  it('always adds up, whatever the weights', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const weights = Array.from({ length: (seed % 9) + 1 }, (_, i) =>
        D(String(((seed * 7919 + i * 104729) % 99991) + 1)).div(100),
      );
      const amount = D(String((seed * 15485863) % 99999989)).div(100);
      const parts = share(amount, weights);
      expect(total(parts).eq(amount)).toBe(true);
      expect(parts.every((part) => part.gte(-1))).toBe(true);
    }
  });

  it('keeps the total of an invoice at its rate', () => {
    const amounts = [D('33.33'), D('33.33'), D('33.34')];
    const dinars = inDinars(amounts, D('145.12345678'));
    expect(total(dinars).toFixed(4)).toBe('14512.3500');
  });
});

describe('landed cost', () => {
  it('shares each charge by its own key', () => {
    const cost = landedCost(
      [
        line('a', { value: '1000', quantity: '100', weight: '300', volume: '1' }),
        line('b', { value: '3000', quantity: '300', weight: '100', volume: '1' }),
      ],
      [
        charge('duty', '400', 'VALUE'),
        charge('freight', '400', 'WEIGHT'),
        charge('container', '400', 'VOLUME'),
        charge('handling', '400', 'QUANTITY'),
      ],
    );
    // a: 100 + 300 + 200 + 100. b: 300 + 100 + 200 + 300.
    expect(cost.lines.get('a')).toMatchObject({ charges: D('700'), landed: D('1700') });
    expect(cost.lines.get('b')).toMatchObject({ charges: D('900'), landed: D('3900') });
    expect(cost.lines.get('a')?.unitCost.toFixed(4)).toBe('17.0000');
    expect(cost.lines.get('b')?.coefficient?.toFixed(4)).toBe('1.3000');
    expect(cost.landed.toFixed(4)).toBe('5600.0000');
  });

  it('gives no cost at all while a weight is missing', () => {
    const lines = [line('a', { weight: '3' }), line('b')];
    const cost = landedCost(lines, [charge('freight', '400', 'WEIGHT')]);
    expect(cost.missing).toEqual([{ lineId: 'b', measure: 'WEIGHT' }]);
    expect(cost.lines.size).toBe(0);
    // The same goods need no weight when nothing is shared by it.
    expect(landedCost(lines, [charge('duty', '400', 'VALUE')]).missing).toEqual([]);
  });

  it('shares by quantity when all goods were sent free of charge', () => {
    const cost = landedCost(
      [line('a', { value: '0', quantity: '1' }), line('b', { value: '0', quantity: '3' })],
      [charge('duty', '100', 'VALUE')],
    );
    expect(cost.lines.get('b')).toMatchObject({ landed: D('75'), coefficient: null });
  });

  it('does not take the rounding of a unit cost for a missing cost', () => {
    const quantity = D('30000');
    // 100 000 / 30 000 = 3.3333, which stock holds as 99 999.
    expect(gap({ quantity, landed: D('100000'), booked: D('99999') }).isZero()).toBe(true);
    expect(gap({ quantity, landed: D('100002'), booked: D('99999') }).toFixed(4)).toBe('3.0000');
  });
});

describe('exchange difference', () => {
  const settle = (remaining: string, unallocated: string, agreed: string) =>
    settledDifference(
      { recorded: D('1000'), remaining: D(remaining), unallocated: D(unallocated) },
      D(agreed),
    );
  it('is a gain for the whole rest of a paid invoice, or a loss within what was paid over', () => {
    expect(settle('40', '0', '-40')).toBe('GAIN');
    expect(settle('40', '0', '-39')).toBeNull();
    expect(settle('0', '25', '25')).toBe('LOSS');
    expect(settle('0', '25', '26')).toBeNull();
    // Nothing was paid yet: the whole debt is not a gain.
    expect(settle('1000', '0', '-1000')).toBeNull();
    expect(settle('0', '0', '0')).toBeNull();
  });
});
