import { cashDayTotals, countedTotal, D, isRoundingGap } from '@zaki/fiscal-engine';
import { describe, expect, it } from 'vitest';
import { settleInOrder, shareBetweenParts } from './allocation.js';
import {
  addDays,
  cashDay,
  vanCashDay,
  closingIsOverdue,
  daysLate,
  startOfDay,
} from './business-day.js';
import { mayBecome, nextStatuses } from './instrument.js';

const ALL = [
  'RECU',
  'REMIS_EN_BANQUE',
  'ENCAISSE',
  'IMPAYE',
  'RESTITUE',
  'ENDOSSE',
  'ANNULE',
] as const;

describe('states of a check', () => {
  const allowed = [
    'RECU>REMIS_EN_BANQUE',
    'RECU>ENDOSSE',
    'RECU>RESTITUE',
    'RECU>ANNULE',
    'REMIS_EN_BANQUE>ENCAISSE',
    'REMIS_EN_BANQUE>IMPAYE',
    'ENDOSSE>IMPAYE',
    'IMPAYE>REMIS_EN_BANQUE',
    'IMPAYE>RESTITUE',
  ];
  it.each(ALL.flatMap((from) => ALL.map((to) => [from, to] as const)))(
    'received: %s to %s follows SPEC.md section 8',
    (from, to) => {
      expect(mayBecome({ direction: 'RECEIVED', status: from }, to)).toBe(
        allowed.includes(`${from}>${to}`),
      );
    },
  );
  it('lets our own check only be debited, refused or cancelled', () => {
    expect(nextStatuses('ISSUED', 'RECU')).toEqual(['ENCAISSE', 'IMPAYE', 'ANNULE']);
    for (const status of ALL.slice(1)) expect(nextStatuses('ISSUED', status)).toEqual([]);
  });
});

describe('cash days', () => {
  it('starts at midnight in Algiers', () => {
    expect(startOfDay('2027-01-04').toISOString()).toBe('2027-01-03T23:00:00.000Z');
  });
  it('crosses months and leap days', () => {
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(daysLate('2027-01-01', '2027-03-01')).toBe(59);
    expect(daysLate('2027-03-01', '2027-01-01')).toBe(0);
  });
  it('gives money received after the closing to the next day', () => {
    expect(cashDay('2027-01-04', null)).toBe('2027-01-04');
    expect(cashDay('2027-01-04', '2027-01-03')).toBe('2027-01-04');
    expect(cashDay('2027-01-04', '2027-01-04')).toBe('2027-01-05');
  });
  it('keeps the cash of a van on the real day after each closing', () => {
    expect(vanCashDay('2027-01-04', null)).toBe('2027-01-04');
    expect(vanCashDay('2027-01-04', '2027-01-04')).toBe('2027-01-04');
    // Closed ahead of the calendar before this rule: the date waits, it never goes back.
    expect(vanCashDay('2027-01-04', '2027-01-06')).toBe('2027-01-06');
    expect(vanCashDay('2027-01-07', '2027-01-06')).toBe('2027-01-07');
  });
  it('blocks from the grace time of the next day, not before', () => {
    const overdue = (now: string, oldestOpenDay: string | null = '2027-01-04') =>
      closingIsOverdue({ oldestOpenDay, now: new Date(now), graceTime: '12:00' });
    expect(overdue('2027-01-05T10:59:59.999Z')).toBe(false);
    expect(overdue('2027-01-05T11:00:00.000Z')).toBe(true);
    expect(overdue('2027-01-05T11:00:00.000Z', null)).toBe(false);
  });
});

describe('sharing a payment', () => {
  const owed = [
    { entryId: 'a', left: D('100') },
    { entryId: 'b', left: D('0') },
    { entryId: 'c', left: D('250.50') },
  ];
  const text = (shares: readonly { entryId: string; amount: { toFixed(n: number): string } }[]) =>
    shares.map((s) => `${s.entryId} ${s.amount.toFixed(2)}`);

  it('settles in order and stops with the money or the items', () => {
    expect(text(settleInOrder(D('120'), owed))).toEqual(['a 100.00', 'c 20.00']);
    expect(text(settleInOrder(D('1000'), owed))).toEqual(['a 100.00', 'c 250.50']);
  });
  it('spreads several methods over several invoices without losing a centime', () => {
    const shares = settleInOrder(D('350.50'), owed);
    const parts = shareBetweenParts([D('60.25'), D('300')], shares);
    expect(parts.map(text)).toEqual([['a 60.25'], ['a 39.75', 'c 250.50']]);
  });
  it('leaves the rest with its own part', () => {
    expect(shareBetweenParts([D('100'), D('5')], [{ entryId: 'a', amount: D('100') }])[1]).toEqual(
      [],
    );
  });
});

describe('closing', () => {
  const move = (kind: string, direction: 'IN' | 'OUT', amount: string, stampDuty = '0') => ({
    kind,
    direction,
    amount: D(amount),
    stampDuty: D(stampDuty),
  });
  it('reproduces the example of fiscal-dz.md, section 8', () => {
    const day = cashDayTotals(D('5000'), [
      move('CUSTOMER_RECEIPT', 'IN', '21653.42', '215'),
      move('EXPENSE', 'OUT', '1200'),
      move('INTERNAL_TRANSFER', 'OUT', '20000'),
    ]);
    expect(day.expected.toFixed(2)).toBe('5453.42');
    expect(day.stampDuty.toFixed(2)).toBe('215.00');
    expect(D('5450').minus(day.expected).toFixed(2)).toBe('-3.42');
  });
  it('calls a gap rounding only when centimes explain it, in the right direction', () => {
    const { rounding } = cashDayTotals(D('0'), [
      move('CUSTOMER_RECEIPT', 'IN', '1000.42'),
      move('CUSTOMER_RECEIPT', 'IN', '500'),
      move('EXPENSE', 'OUT', '200.30'),
    ]);
    // 0.42 not received and 0.70 given too much, or 0.58 received too much and 0.30 kept.
    expect([rounding.missing.toFixed(2), rounding.extra.toFixed(2)]).toEqual(['1.12', '0.88']);
    const gaps = ['-1.12', '0.88', '-1.13', '0.89', '0'];
    expect(gaps.map((gap) => isRoundingGap(gap, rounding))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    const whole = cashDayTotals(D('0'), [move('CUSTOMER_RECEIPT', 'IN', '500')]);
    expect(isRoundingGap('-0.5', whole.rounding)).toBe(false);
  });
  it('takes back the duty of a reversed receipt', () => {
    const day = cashDayTotals(D('0'), [
      move('CUSTOMER_RECEIPT', 'IN', '505', '5'),
      move('REVERSAL', 'OUT', '505', '5'),
    ]);
    expect([day.expected.toFixed(2), day.stampDuty.toFixed(2)]).toEqual(['0.00', '0.00']);
  });
  it('adds up notes and coins', () => {
    expect(countedTotal({ '2000': 14, '1000': 61, '500': 37, '5': 1 }).toFixed(2)).toBe(
      '107505.00',
    );
    expect(countedTotal({}).toFixed(2)).toBe('0.00');
  });
});
