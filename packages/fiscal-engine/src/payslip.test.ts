import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canonicalize,
  computeSlip,
  D,
  payrollRunPayload,
  payrollTaxes,
  sum,
  toAmount,
  type Amount,
  type PayrollRunRecord,
  type SlipEarning,
  type SlipInput,
} from './index.js';
import { DZ_2026 } from './testing/rulesets.js';

const money = (value: Amount) => toAmount(value).replace(/00$/, '');
const salary = (amount: string): SlipEarning => ({
  amount,
  isContributory: true,
  irgRule: 'MONTHLY',
});
const slip = (earnings: SlipEarning[], over: Partial<SlipInput> = {}) =>
  computeSlip({
    ruleset: DZ_2026,
    fund: 'CNAS',
    irgCategory: 'STANDARD',
    earnings,
    deductions: [],
    employerCharges: [],
    ...over,
  });

describe('gross to net', () => {
  it('gives the full slip of fiscal-dz.md, section 10.2', () => {
    const r = slip([salary('60000')]);
    expect([r.employeeContributions, r.tax.base, r.tax.total, r.net].map(money)).toEqual([
      '5400.00',
      '54600.00',
      '7042.00',
      '47558.00',
    ]);
    expect(money(r.employerContributions)).toBe('15600.00');
    expect(r.contributions).toHaveLength(2);
  });

  it('adds leave and bad weather in construction, and taxes net of the CNAS only', () => {
    const r = slip([salary('60000')], { fund: 'CACOBATPH' });
    const amounts = Object.fromEntries(
      r.contributions.map((c) => [`${c.scheme}:${c.payer}`, money(c.amount)]),
    );
    expect(amounts).toEqual({
      'CNAS:EMPLOYEE': '5400.00',
      'CNAS:EMPLOYER': '15600.00',
      'CACOBATPH_LEAVE:EMPLOYER': '7326.00',
      'CACOBATPH_WEATHER:EMPLOYEE': '225.00',
      'CACOBATPH_WEATHER:EMPLOYER': '225.00',
    });
    expect(money(r.tax.base)).toBe('54600.00');
    expect(money(r.net)).toBe('47333.00');
  });

  it('follows the ruleset when more contributions reduce taxable pay', () => {
    const ruleset = {
      ...DZ_2026,
      parameters: DZ_2026.parameters.map((p) =>
        p.key === 'irg_deductible_schemes' ? { ...p, valueText: 'CNAS,CACOBATPH_WEATHER' } : p,
      ),
    };
    expect(money(slip([salary('60000')], { fund: 'CACOBATPH', ruleset }).tax.base)).toBe(
      '54375.00',
    );
  });

  it('taxes a quarterly bonus at the flat rate, net of its own contribution', () => {
    const r = slip([
      salary('60000'),
      { amount: '18000', isContributory: true, irgRule: 'OCCASIONAL' },
    ]);
    expect(money(r.employeeContributions)).toBe('7020.00');
    expect([r.tax.occasionalBase, r.tax.occasional].map(money)).toEqual(['16380.00', '1638.00']);
    expect([r.tax.monthlyBase, r.tax.monthly.irg].map(money)).toEqual(['54600.00', '7042.00']);
    expect(money(r.net)).toBe('62300.00');
  });

  it('spreads arrears over the months they belong to', () => {
    const r = slip([
      salary('60000'),
      { amount: '20000', isContributory: true, irgRule: 'BACK_PAY', months: 4 },
    ]);
    expect([r.tax.backPayBase, r.tax.backPay].map(money)).toEqual(['18200.00', '4914.00']);
    expect(money(D(r.net).minus('47558'))).toBe('13286.00');
  });

  it('keeps an allowance outside both bases', () => {
    const r = slip([salary('60000'), { amount: '4000', isContributory: false, irgRule: 'NONE' }]);
    expect([r.gross, r.contributionBase, r.tax.base, r.net].map(money)).toEqual([
      '64000.00',
      '60000.00',
      '54600.00',
      '51558.00',
    ]);
  });

  it('takes an absence off, then deductions, and never contributes on negative pay', () => {
    const r = slip([salary('60000'), salary('-5000.50')], { deductions: ['3000', '1000'] });
    expect(money(r.contributionBase)).toBe('54999.50');
    expect(money(r.otherDeductions)).toBe('4000.00');
    const none = slip([salary('1000'), salary('-2000')]);
    expect([none.contributionBase, none.tax.total, none.net].map(money)).toEqual([
      '0.00',
      '0.00',
      '-1000.00',
    ]);
  });

  it('exempts pay up to 30,000 and treats disabled workers apart', () => {
    expect(money(slip([salary('24000')]).net)).toBe('21840.00');
    const reduced = slip([salary('46703.30')], { irgCategory: 'REDUCED' });
    expect(money(reduced.tax.base)).toBe('42500.00');
    expect(money(reduced.tax.total)).toBe('3774.52');
  });

  it('computes training and apprenticeship on the whole payroll', () => {
    expect(payrollTaxes(DZ_2026, '1000000').map((t) => [t.scheme, money(t.amount)])).toEqual([
      ['TRAINING_TAX', '10000.00'],
      ['APPRENTICESHIP_TAX', '10000.00'],
    ]);
  });

  const cents = (max: number) =>
    fc
      .integer({ min: 0, max })
      .map((n) => `${Math.trunc(n / 100)}.${String(n % 100).padStart(2, '0')}`);
  it('always balances, and a higher salary never pays less', () => {
    fc.assert(
      fc.property(cents(50_000_000), cents(5_000_000), cents(100_000), (base, bonus, more) => {
        const earnings = [
          salary(base),
          { amount: bonus, isContributory: true, irgRule: 'OCCASIONAL' } as const,
        ];
        const r = slip(earnings);
        expect(
          sum([r.net, r.tax.total, r.employeeContributions, r.otherDeductions]).eq(r.gross),
        ).toBe(true);
        for (const value of [r.net, r.tax.total, r.employeeContributions]) {
          expect(value.decimalPlaces()).toBeLessThanOrEqual(2);
        }
        // Two centimes: contribution and tax are each rounded.
        const higher = slip([...earnings, salary(more)]);
        expect(higher.net.plus('0.02').gte(r.net)).toBe(true);
      }),
    );
  });
});

describe('payroll_run.v1', () => {
  const line = { lineNo: 1, code: 'R100', label: 'Salaire de base', kind: 'EARNING' };
  const run: PayrollRunRecord = {
    id: 'b',
    dossierId: 'd',
    year: 2026,
    month: 3,
    runNo: 1,
    correctsId: null,
    ruleset: { code: 'DZ-2026', version: 1, sha256: 'x' },
    validatedById: 'u',
    validatedAt: '2026-03-31T10:00:00.000Z',
    totals: {
      gross: '1',
      employeeContributions: '0',
      employerContributions: '0',
      irg: '0',
      net: '1',
    },
    slips: ['s2', 's1'].map((id) => ({
      id,
      employeeId: 'e',
      contractId: null,
      identity: { code: 'E1' },
      workedDays: '22',
      workedHours: '176',
      gross: '1',
      contributionBase: '0',
      employeeContributions: '0',
      employerContributions: '0',
      irgBase: '0',
      irg: '0',
      otherDeductions: '0',
      net: '1',
      lines: [
        { ...line, lineNo: 10, base: null, rate: null, units: null, amount: '1' },
        { ...line, lineNo: 2, base: '1', rate: '100', units: null, amount: '1' },
      ],
    })),
  };
  it('does not depend on the order in which rows were read', () => {
    const shuffled = {
      ...run,
      slips: [...run.slips].reverse().map((s) => ({ ...s, lines: [...s.lines].reverse() })),
    };
    const text = canonicalize(payrollRunPayload(run));
    expect(canonicalize(payrollRunPayload(shuffled))).toBe(text);
    expect(text).toContain('"period":"2026-03"');
    expect(text.indexOf('"line_no":"2"')).toBeLessThan(text.indexOf('"line_no":"10"'));
  });
});
