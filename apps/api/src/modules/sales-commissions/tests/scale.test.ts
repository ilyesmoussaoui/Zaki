import { D, sum } from '@zaki/fiscal-engine';
import { describe, expect, it } from 'vitest';
import type { CommissionFigures } from '../../sales-wholesale/index.js';
import { flowsOf, sharesOf } from '../domain/earning.js';
import { lastDay, monthsBefore } from '../domain/month.js';
import { applyLadder, ladderDefect, type Ladder, type Terms } from '../domain/scale.js';
import { computeMonth, type Accrual } from '../domain/statement.js';

const ladder: Ladder = {
  familyId: null,
  tiers: [
    { from: '0', rate: '1' },
    { from: '100000', rate: '2' },
    { from: '500000', rate: '3.5' },
  ],
};
const amount = (mode: 'PROGRESSIVE' | 'WHOLE', base: string) =>
  applyLadder(mode, ladder, D(base)).amount.toFixed(2);

describe('a scale of rates', () => {
  it('gives each slice its own rate, or the whole month the rate it reached', () => {
    expect(amount('PROGRESSIVE', '99999.99')).toBe('1000.00');
    expect(amount('PROGRESSIVE', '600000')).toBe('12500.00');
    expect(amount('WHOLE', '99999.99')).toBe('1000.00');
    expect(amount('WHOLE', '100000')).toBe('2000.00');
    expect(amount('WHOLE', '600000')).toBe('21000.00');
    expect(amount('PROGRESSIVE', '0')).toBe('0.00');
  });

  it('costs a month below zero what the same month would have earned', () => {
    expect(amount('PROGRESSIVE', '-600000')).toBe('-12500.00');
    expect(amount('WHOLE', '-600000')).toBe('-21000.00');
  });

  it('refuses tiers that do not start at zero, do not rise, or name a family twice', () => {
    expect(ladderDefect([ladder])).toBeNull();
    const wrong = (tiers: Ladder['tiers']) => ladderDefect([{ familyId: null, tiers }]);
    expect(wrong([{ from: '10', rate: '1' }])).toEqual({
      path: 'ladders.0.tiers.0.from',
      code: 'must_start_at_zero',
    });
    expect(wrong([...ladder.tiers, { from: '500000', rate: '4' }])?.code).toBe('must_rise');
    expect(ladderDefect([ladder, ladder])).toEqual({
      path: 'ladders.1.familyId',
      code: 'duplicate',
    });
  });
});

const terms: Terms = { basis: 'COLLECTED_HT', tierMode: 'WHOLE', ladders: [ladder] };
const row = (base: string, collectedOn: string, occurredOn = collectedOn): Accrual => ({
  allocationId: 'a',
  documentId: 'd',
  familyId: null,
  collectedOn,
  occurredOn,
  collected: D(base),
  base: D(base),
});

describe('a month', () => {
  it('takes back what a bounced check had brought, with the tier it had opened', () => {
    const result = computeMonth({
      month: '2026-07',
      rows: [row('50000', '2026-07-10'), row('-60000', '2026-06-20', '2026-07-05')],
      termsOf: () => terms,
      settled: () => [row('60000', '2026-06-20'), row('50000', '2026-06-21')],
    });
    // June was 110 000 at 2 %, and is now 50 000 at 1 %.
    expect(result.adjustments.map((a) => [a.month, a.before.toFixed(), a.after.toFixed()])).toEqual(
      [['2026-06', '2200', '500']],
    );
    expect(result.adjustment.toFixed()).toBe('-1700');
    expect(result.commission.toFixed()).toBe('500');
    expect(result.collected.toFixed()).toBe('50000');
  });

  it('knows its last day, and the months before it', () => {
    expect([lastDay('2028-02'), lastDay('2026-12')]).toEqual(['2028-02-29', '2026-12-31']);
    expect(monthsBefore('2026-02', 14)).toBe('2024-12');
  });
});

const figures = (more: Partial<CommissionFigures> = {}): CommissionFigures => ({
  id: 'f1',
  number: 'F-1',
  type: 'FACTURE',
  partnerId: 'p',
  salesRepId: 'r',
  correctsId: null,
  totalHt: '1000',
  totalTtc: '1190',
  packagingDeposit: '0',
  margin: '400',
  products: [
    { productId: 'x', ht: '333' },
    { productId: 'y', ht: '667' },
  ],
  ...more,
});

describe('money on an invoice', () => {
  it('leaves out the deposit on crates, and always adds up over the families', () => {
    const shares = sharesOf(
      D('100'),
      figures({ packagingDeposit: '210' }),
      { ...terms, basis: 'COLLECTED_AMOUNT' },
      (id) => (id === 'x' ? 'family' : null),
    );
    // 100 on an invoice of 1 400, of which 210 is a deposit.
    expect(sum((shares ?? []).map((s) => s.collected)).toFixed()).toBe('85');
    expect(shares).toHaveLength(2);
  });

  it('counts only the products that a scale covers, and waits for an unknown cost', () => {
    const only = sharesOf(D('1190'), figures(), terms, (id) => (id === 'x' ? 'family' : undefined));
    expect(only?.map((s) => [s.familyId, s.base.toFixed()])).toEqual([['family', '333']]);
    const margin = { ...terms, basis: 'COLLECTED_MARGIN' } as const;
    expect(sharesOf(D('1190'), figures({ margin: null }), margin, () => null)).toBeNull();
    const [loss] = sharesOf(D('595'), figures({ margin: '-100' }), margin, () => null) ?? [];
    expect(loss?.base.toFixed()).toBe('-50');
  });

  it('moves with an avoir only when the client uses it elsewhere', () => {
    const avoir = figures({ id: 'av', type: 'AVOIR', correctsId: 'f1' });
    const known = new Map([avoir, figures(), figures({ id: 'f2' })].map((f) => [f.id, f]));
    const match = (debitId: string) =>
      ({
        id: 'm',
        date: '2026-06-10',
        amount: '119',
        reversesId: null,
        released: false,
        debit: { kind: 'FACTURE', salesDocumentId: debitId, paymentId: null },
        credit: { kind: 'AVOIR', salesDocumentId: 'av', paymentId: null },
      }) as const;
    expect(flowsOf(match('f1'), known, new Map())).toEqual([]);
    expect(
      flowsOf(match('f2'), known, new Map()).map((f) => [f.documentId, f.amount.toFixed()]),
    ).toEqual([
      ['av', '-119'],
      ['f2', '119'],
    ]);
  });
});
