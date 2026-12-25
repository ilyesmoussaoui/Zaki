import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { D, text4, ZERO } from '../../catalog-colisage/index.js';
import { costOf, issue, NO_STOCK, receive, revalue, takeBack, type CostState } from './pmp.js';

const state = (quantity: string, value: string, pmp: string): CostState => ({
  quantity: D(quantity),
  value: D(value),
  pmp: D(pmp),
});
const show = (s: CostState) => [text4(s.quantity), text4(s.value), text4(s.pmp)];

describe('average cost', () => {
  it('averages a receipt with what is there', () => {
    const first = receive(NO_STOCK, D('100'), D('50'));
    const second = receive(first.after, D('50'), D('62'));
    expect(show(second.after)).toEqual(['150.0000', '8100.0000', '54.0000']);
    expect(text4(second.value)).toBe('3100.0000');
  });

  it('leaves no centime behind when the last unit goes', () => {
    const { after } = receive(NO_STOCK, D('3'), D('33.3333'));
    const gone = issue(issue(after, D('1')).after, D('2'));
    expect(show(gone.after)).toEqual(['0.0000', '0.0000', '33.3333']);
  });

  it('values goods sold in advance at the cost they turn out to have', () => {
    const sold = issue(state('0', '0', '40'), D('10'));
    expect(show(sold.after)).toEqual(['-10.0000', '-400.0000', '40.0000']);
    const { after, value } = receive(sold.after, D('30'), D('45'));
    expect(show(after)).toEqual(['20.0000', '900.0000', '45.0000']);
    expect(text4(value)).toBe('1300.0000');
  });

  it('puts the average back when a wrong receipt is undone', () => {
    const before = state('100', '5000', '50');
    const wrong = receive(before, D('10'), D('500'));
    expect(show(takeBack(wrong.after, D('10'), D('500')).after)).toEqual(show(before));
  });

  it('does not let an undone receipt push the value below zero', () => {
    const { after } = takeBack(state('10', '100', '10'), D('5'), D('30'));
    expect(show(after)).toEqual(['5.0000', '50.0000', '10.0000']);
  });

  it('shares a late cost between stock and goods already sold', () => {
    const { step, expensed } = revalue(state('40', '2000', '50'), D('100'), D('500'));
    expect(show(step.after)).toEqual(['40.0000', '2200.0000', '55.0000']);
    expect(text4(expensed)).toBe('300.0000');
    const gone = revalue(state('0', '0', '50'), D('100'), D('500'));
    expect([text4(gone.step.value), text4(gone.expensed)]).toEqual(['0.0000', '500.0000']);
  });

  it('changes neither average nor value when goods change place', () => {
    const before = state('7', '100.0001', '14.2857');
    const out = costOf(before, D('-7'), { kind: 'CURRENT' }, null).step;
    const back = costOf(out.after, D('7'), { kind: 'MIRROR' }, out).step;
    expect(show(back.after)).toEqual(show(before));
  });

  it('holds for any sequence: values add up, and nothing in stock has a negative value', () => {
    const move = fc.record({
      incoming: fc.boolean(),
      quantity: fc.integer({ min: 1, max: 9_999_999 }),
      cost: fc.integer({ min: 0, max: 99_999_999 }),
    });
    const scaled = (n: number) => D(`${n}`).div('10000');
    fc.assert(
      fc.property(fc.array(move, { maxLength: 40 }), (moves) => {
        let now = NO_STOCK;
        let total = ZERO;
        for (const { incoming, quantity, cost } of moves) {
          const step = incoming
            ? receive(now, scaled(quantity), scaled(cost))
            : issue(now, scaled(quantity));
          total = total.plus(step.value);
          now = step.after;
          expect(now.pmp.gte(0)).toBe(true);
          if (now.quantity.gte(0)) expect(now.value.gte(0)).toBe(true);
          if (now.quantity.isZero()) expect(now.value.isZero()).toBe(true);
        }
        expect(total.eq(now.value)).toBe(true);
      }),
    );
  });
});
