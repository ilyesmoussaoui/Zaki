import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { splitCash, stampCredit, stampDutyFor, stampDutyOnCash, toAmount } from './index.js';
import { DZ_2026, DZ_2027_DRAFT, withParameters } from './testing/rulesets.js';

const plain = (value: Parameters<typeof toAmount>[0]) => toAmount(value).replace(/00$/, '');
const cash = (cents: number) =>
  `${(cents - (cents % 100)) / 100}.${`${cents % 100}`.padStart(2, '0')}`;

describe('boundary table, section 6.3', () => {
  it.each([
    ['300.00', '0', '0', '0.00', '0.00'],
    ['300.01', '4', '1', '5.00', '5.00'],
    ['500.00', '5', '1', '5.00', '5.00'],
    ['500.01', '6', '1', '6.00', '6.00'],
    ['1001.00', '11', '1', '11.00', '11.00'],
    ['30000.00', '300', '1', '300.00', '300.00'],
    ['30000.01', '301', '1.5', '451.50', '451.50'],
    ['100000.00', '1000', '1.5', '1500.00', '1500.00'],
    ['100000.01', '1001', '2', '2002.00', '2002.00'],
    ['499900.01', '5000', '2', '10000.00', '10000.00'],
    ['500000.01', '5001', '2', '10002.00', '10000.00'],
    ['1190000.00', '11900', '2', '23800.00', '10000.00'],
  ])('%s DA', (received, tranches, rate, duty2026, duty2027) => {
    const now = stampDutyOnCash(DZ_2026, received);
    expect([now.tranches.toFixed(), now.rate.toFixed(), plain(now.duty)]).toEqual([
      tranches,
      rate,
      duty2026,
    ]);
    const draft = stampDutyOnCash(DZ_2027_DRAFT, received);
    expect([plain(draft.beforeCap), plain(draft.duty)]).toEqual([duty2026, duty2027]);
  });
  it('pays the worked invoice in cash: 215 tranches, 215.00', () => {
    const stamp = stampDutyOnCash(DZ_2026, '21438.42');
    expect([
      stamp.tranches.toFixed(),
      plain(stamp.duty),
      plain(stamp.base.plus(stamp.duty)),
    ]).toEqual(['215', '215.00', '21653.42']);
  });
  it('can read the law slice by slice instead, when the ruleset says so', () => {
    const marginal = withParameters(DZ_2026, { stamp_method: 'MARGINAL' });
    expect(plain(stampDutyOnCash(marginal, '30000.01').duty)).toBe('301.50');
    expect(plain(stampDutyOnCash(marginal, '100000.01').duty)).toBe('1352.00');
    expect(plain(stampDutyOnCash(marginal, '300.01').duty)).toBe('5.00');
  });
});

describe('stampDutyFor', () => {
  it.each([
    ['CASH', '1500.00'],
    ['CASH_BANK_DEPOSIT', '1500.00'],
    ['CHECK', '0.00'],
    ['DRAFT', '0.00'],
    ['BANK_TRANSFER', '0.00'],
    ['CARD', '0.00'],
  ])('%s', (mode, duty) => {
    expect(plain(stampDutyFor(DZ_2026, mode, '100000').duty)).toBe(duty);
  });
  it('refuses an unknown method, a negative sum and half a centime', () => {
    expect(() => stampDutyFor(DZ_2026, 'BARTER', '1')).toThrow('PAYMENT_MODE_UNKNOWN');
    expect(() => stampDutyOnCash(DZ_2026, '-1')).toThrow('CASH_INVALID');
    expect(() => stampDutyOnCash(DZ_2026, '1.005')).toThrow('CASH_INVALID');
  });
});

describe('fixed sum handed over, section 6.4', () => {
  it.each([
    ['305.00', '300.00', '0.00', '5.00'],
    ['30400.00', '30000.00', '300.00', '100.00'],
    ['50000.00', '49260.50', '739.50', '0.00'],
    ['101800.00', '100000.00', '1500.00', '300.00'],
    ['0.00', '0.00', '0.00', '0.00'],
  ])('%s DA', (handed, credited, duty, change) => {
    const split = splitCash(DZ_2026, handed);
    expect([split.credited, split.stamp.duty, split.change].map(plain)).toEqual([
      credited,
      duty,
      change,
    ]);
  });
  it('is always the largest sum that fits, under every ruleset', () => {
    const rulesets = [
      DZ_2026,
      DZ_2027_DRAFT,
      withParameters(DZ_2026, { stamp_method: 'MARGINAL' }),
      withParameters(DZ_2026, { stamp_exempt_up_to: '250', stamp_tranche_size: '70' }),
    ];
    const amounts = fc.oneof(fc.nat(100_000), fc.nat(15_000_000), fc.nat(2_000_000_000));
    fc.assert(
      fc.property(fc.constantFrom(...rulesets), amounts, (ruleset, cents) => {
        const split = splitCash(ruleset, cash(cents));
        expect(split.change.gte(0)).toBe(true);
        expect(split.credited.plus(split.stamp.duty).plus(split.change).eq(cash(cents))).toBe(true);
        const more = stampDutyOnCash(ruleset, split.credited.plus('0.01'));
        expect(more.base.plus(more.duty).gt(cash(cents))).toBe(true);
      }),
    );
  });
});

describe('duty given back on cash refunds, section 6.5', () => {
  it('follows the two avoirs of section 5.6', () => {
    // Receipt of 11,965.21 for line 1: 120 tranches.
    const receipt = { originalDuty: '120', originalAmount: '11965.21' };
    const first = stampCredit({ ...receipt, totalRefunded: '4985.51', alreadyCredited: '0' });
    const second = stampCredit({ ...receipt, totalRefunded: '11965.21', alreadyCredited: first });
    expect([first, second].map(plain)).toEqual(['50.00', '70.00']);
  });
  it('refuses to refund more than was received', () => {
    expect(() =>
      stampCredit({
        originalDuty: '5',
        originalAmount: '400',
        totalRefunded: '400.01',
        alreadyCredited: '0',
      }),
    ).toThrow('REFUND_ABOVE_RECEIPT');
  });
});
