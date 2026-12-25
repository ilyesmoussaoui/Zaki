import { describe, expect, it } from 'vitest';
import {
  catchUpDeadline,
  checkSupplierCash,
  closeCash,
  computeG50,
  contribution,
  irgOnSalary,
  formatNumber,
  looksLike,
  pmpAfterReceipt,
  prorata,
  runningTotal,
  toAmount,
  type Amount,
  type G50Entry,
} from './index.js';
import { DZ_2026, DZ_2027_DRAFT } from './testing/rulesets.js';

const plain = (value: Amount) => toAmount(value).replace(/00$/, '');

describe('supplier paid in cash, section 5.5', () => {
  it.each([
    ['1000000.00', '0', ['CASH'], false],
    ['1000000.01', '0', ['CASH'], true],
    ['1190000.00', '190000', ['CASH'], true],
    ['1190000.00', '190000', ['CASH_BANK_DEPOSIT'], false],
    ['1190000.00', '190000', ['CHECK', 'CASH'], true],
  ])('%s with %s TVA by %j', (ttc, tva, modes, overLimit) => {
    const result = checkSupplierCash(DZ_2026, { ttc, tva, modes });
    expect(result.overLimit).toBe(overLimit);
    expect(plain(result.tvaAtRisk)).toBe(overLimit ? plain(tva) : '0.00');
  });
});

describe('deduction', () => {
  it('gives forgotten TVA until 20 December of the next year', () => {
    expect(catchUpDeadline(DZ_2026, '2026-03-15')).toEqual({
      lastDay: '2027-12-20',
      lastPeriod: '2027-11',
    });
    expect(catchUpDeadline(DZ_2027_DRAFT, '2027-03-15')).toEqual({
      lastDay: '2029-01-20',
      lastPeriod: '2028-12',
    });
  });
  it('rounds the prorata up to a whole percent', () => {
    expect(prorata('2', '1')?.toFixed()).toBe('67');
    expect(prorata('5', '0')?.toFixed()).toBe('100');
    expect(prorata('0', '5')?.toFixed()).toBe('0');
    expect(prorata('0', '0')).toBeNull();
  });
});

describe('G50 of January 2027, section 12.2', () => {
  const entry = (e: Partial<G50Entry> & Pick<G50Entry, 'kind' | 'amount'>): G50Entry => ({
    rate: '19',
    base: '0',
    isLate: false,
    isDeductible: true,
    isCapitalGood: false,
    prorata: null,
    ...e,
  });
  const entries = [
    entry({ kind: 'TVA_COLLECTED', base: '1000000', amount: '190000' }),
    entry({ kind: 'TVA_COLLECTED', rate: '9', base: '400000', amount: '36000' }),
    entry({ kind: 'TVA_COLLECTED', base: '-50000', amount: '-9500' }),
    entry({ kind: 'TVA_DEDUCTIBLE', base: '700000', amount: '133000' }),
    entry({ kind: 'TVA_DEDUCTIBLE', base: '100000', amount: '19000', isCapitalGood: true }),
    entry({ kind: 'TVA_DEDUCTIBLE', base: '20000', amount: '3800', isLate: true }),
    entry({ kind: 'TVA_DEDUCTIBLE', base: '1000000', amount: '190000', isDeductible: false }),
    entry({ kind: 'STAMP_DUTY', rate: null, amount: '4215' }),
    entry({ kind: 'IRG_WITHHELD', rate: null, amount: '7042' }),
  ];
  const { lines, totals } = computeG50({ entries, creditBroughtForward: '12000', other: '0' });

  it('matches the worked example', () => {
    expect(plain(totals.collected)).toBe('216500.00');
    expect(plain(totals.deductible.plus(totals.deductibleLate))).toBe('155800.00');
    expect(plain(totals.refused)).toBe('190000.00');
    expect(plain(totals.tvaDue)).toBe('48700.00');
    expect(plain(totals.toPay)).toBe('59957.00');
    expect(plain(totals.creditCarriedForward)).toBe('0.00');
  });
  it('puts each entry on its line', () => {
    const shown = Object.fromEntries(lines.map((l) => [l.key, [plain(l.base), plain(l.amount)]]));
    expect(shown).toMatchObject({
      SALES_TVA19: ['950000.00', '180500.00'],
      SALES_TVA9: ['400000.00', '36000.00'],
      DEDUCTIBLE_CAPITAL_GOODS: ['100000.00', '19000.00'],
      DEDUCTIBLE_CATCHUP: ['20000.00', '3800.00'],
      TOTAL_PAYABLE: ['0.00', '59957.00'],
    });
  });
  it('carries a credit forward instead of paying a negative tax', () => {
    const bought = [entry({ kind: 'TVA_DEDUCTIBLE', base: '1000', amount: '190' })];
    const month = computeG50({ entries: bought, creditBroughtForward: '10', other: '0' }).totals;
    expect([month.tvaDue, month.creditCarriedForward, month.toPay].map(plain)).toEqual([
      '0.00',
      '200.00',
      '0.00',
    ]);
  });
  it('applies the yearly prorata to purchases, and keeps exempt sales apart', () => {
    const mixed = [
      entry({ kind: 'TVA_COLLECTED', rate: '0', base: '500', amount: '0' }),
      entry({ kind: 'TVA_DEDUCTIBLE', base: '1000', amount: '190', prorata: '67' }),
    ];
    const month = computeG50({ entries: mixed, creditBroughtForward: '0', other: '0' }).totals;
    expect(plain(month.turnoverExempt)).toBe('500.00');
    expect(plain(month.deductible)).toBe('127.30');
  });
});

describe('daily closing, section 8', () => {
  it('matches the worked example', () => {
    const z = closeCash({
      opening: '5000',
      entries: ['21438.42', '215'],
      withdrawals: ['1200', '20000'],
      counted: '5450',
    });
    expect([z.expected, z.difference].map(plain)).toEqual(['5453.42', '-3.42']);
    expect(plain(runningTotal('100', '21438.42', '4985.51'))).toBe('16552.91');
  });
});

describe('IRG table, section 10.2', () => {
  it.each([
    ['30000', '2300.00', '1000.00', '0.00', '0.00'],
    ['30001', '2300.23', '1000.00', '2.15', '1.51'],
    ['32500', '2875.00', '1150.00', '1143.20', '649.11'],
    ['34000', '3220.00', '1288.00', '1699.26', '964.70'],
    ['35000', '3450.00', '1380.00', '2069.96', '1175.10'],
    ['42500', '5275.00', '1500.00', '3775.00', '3774.52'],
    ['91000', '18700.00', '1500.00', '17200.00', '17200.00'],
    ['400000', '120200.00', '1500.00', '118700.00', '118700.00'],
  ])('R = %s', (pay, gross, abatement, standard, reduced) => {
    const result = irgOnSalary(DZ_2026, pay);
    expect([result.gross, result.abatement, result.irg].map(plain)).toEqual([
      gross,
      abatement,
      standard,
    ]);
    expect(plain(irgOnSalary(DZ_2026, pay, 'REDUCED').irg)).toBe(reduced);
  });
  it('computes the full slip of 60,000', () => {
    const cnas = contribution(DZ_2026, 'CNAS', 'EMPLOYEE', '60000');
    const taxable = cnas.neg().plus('60000');
    const { irg } = irgOnSalary(DZ_2026, taxable);
    expect([cnas, taxable, irg, taxable.minus(irg)].map(plain)).toEqual([
      '5400.00',
      '54600.00',
      '7042.00',
      '47558.00',
    ]);
    const employer = (scheme: string) => plain(contribution(DZ_2026, scheme, 'EMPLOYER', '60000'));
    expect(['CNAS', 'CACOBATPH_LEAVE', 'CACOBATPH_WEATHER'].map(employer)).toEqual([
      '15600.00',
      '7326.00',
      '225.00',
    ]);
  });
});

describe('PMP', () => {
  it('averages with what is in stock', () => {
    const at = (quantityBefore: string) =>
      toAmount(
        pmpAfterReceipt({ quantityBefore, pmpBefore: '100', quantityIn: '50', unitCost: '130' }),
      );
    expect(at('100')).toBe('110.0000');
    expect(at('0')).toBe('130.0000');
    expect(at('-20')).toBe('130.0000');
  });
});

describe('identifiers', () => {
  it('accepts usual formats and keeps leading zeros', () => {
    expect(looksLike('NIF', '001216098765432')).toBe(true);
    expect(looksLike('NIF', '0012 1609 8765 432')).toBe(true);
    expect(looksLike('NIF', '1216098765432')).toBe(false);
    expect(looksLike('RC', '16/00-0000001B27')).toBe(true);
    expect(looksLike('AI', '16010000001')).toBe(true);
    expect(looksLike('NIS', '001616010000001')).toBe(true);
  });
});

describe('document numbers', () => {
  const series = { prefix: 'FAC', seriesCode: 'MAIN', fiscalYear: 2027, padding: 6 };
  it('names the series only when it is not the main one', () => {
    expect(formatNumber(series, 1n)).toBe('FAC-2027-000001');
    expect(formatNumber({ ...series, prefix: 'BL', seriesCode: 'V03' }, 1n)).toBe(
      'BL-V03-2027-000001',
    );
    expect(formatNumber(series, 1000000n)).toBe('FAC-2027-1000000');
  });
});
