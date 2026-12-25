import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { D, sum, toAmount, ZERO } from './amounts.js';
import { entryNumber, yearLabel, yearPeriods, yearStartOn } from './calendar.js';
import { accountType, isHeading, SCF_CHART, TREASURY_PARENTS } from './chart.js';
import { csvAmount, csvText } from './csv.js';
import { planOf } from './facts.js';
import { autoMatches, nextLetter } from './lettering.js';
import { buildLines, type LedgerAccount } from './posting.js';
import { DEFAULT_RULES, ruleId } from './rules.js';
import { bilan, incomeStatement, netResult, type AccountBalance } from './statements.js';
import { addColumns, presentRows, sixColumns } from './trial-balance.js';

const PARTNER = '0193f000-0000-7000-8000-000000000001';
const accounts = new Map<string, LedgerAccount>(
  SCF_CHART.map(({ code, fr, ar }) => [
    code,
    {
      id: code,
      code,
      nameFr: fr,
      nameAr: ar,
      isPostable: !isHeading(code),
      archivedAt: null,
    },
  ]),
);
const at = (code: string) => accounts.get(code)!;
const book = {
  byCode: accounts,
  rules: new Map(
    DEFAULT_RULES.map((r) => [
      ruleId(r.source, r.key),
      { debit: at(r.debit), credit: at(r.credit) },
    ]),
  ),
  treasury: (ref: { kind: string }) => {
    const code = `${TREASURY_PARENTS[ref.kind]}001`;
    return { ...at('30'), id: code, code };
  },
};
/** `{ '411': '1190', '700': '-1000' }`: debit positive, credit negative. */
const posted = (source: string, plan: ReturnType<typeof planOf>) =>
  Object.fromEntries(
    buildLines(source, plan, book).map((l) => [l.account.code, l.debit.minus(l.credit).toFixed()]),
  );
const amount = fc.integer({ min: 0, max: 10 ** 12 }).map((n) => toAmount(D(String(n)).div(100)));
const add = (...parts: string[]) => toAmount(sum(parts));

const sale = {
  date: '2027-01-05',
  number: 'F1',
  label: 'x',
  partnerId: PARTNER,
  partnerName: 'Client',
  documentType: 'FACTURE' as const,
  avoirReason: null,
  dueDate: null,
  goodsHt: '1000',
  servicesHt: '200',
  tva: '228',
  packagingDeposit: '50',
  ttc: '1478',
};
const cash = {
  date: '2027-01-05',
  number: null,
  label: 'x',
  kind: 'CUSTOMER_RECEIPT',
  reversedKind: null as string | null,
  direction: 'IN' as 'IN' | 'OUT',
  mode: 'CASH',
  amount: '1010',
  stampDuty: '10',
  stampCredit: '0',
  account: { id: PARTNER, kind: 'CASHBOX', code: 'C', name: 'Caisse' },
  partnerId: PARTNER,
  partnerName: 'Client',
  instrumentId: null,
  expense: null,
};
const cashPlan = (more: Partial<Omit<typeof cash, 'expense'>> & { expense?: object }) =>
  posted(
    'TREASURY_TRANSACTION',
    planOf('treasury.transaction.recorded.v1', { ...cash, ...more } as never),
  );
const stockPlan = (operationType: string, value: string, reversedType: string | null = null) =>
  posted(
    'STOCK_OPERATION',
    planOf('inventory.operation.validated.v1', {
      date: '2027-01-05',
      number: null,
      label: 'x',
      operationType,
      reversedType,
      value,
      soldValue: '0',
    }),
  );

describe('the chart', () => {
  it('has a name in both languages, no account twice, and a parent for each', () => {
    const codes = SCF_CHART.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const { code, fr, ar } of SCF_CHART) {
      expect(fr, code).toBeTruthy();
      expect(ar, code).toMatch(/[\u0600-\u06FF]/);
      if (code.length > 2)
        expect(
          codes.some((c) => c.length < code.length && code.startsWith(c)),
          code,
        ).toBe(true);
    }
  });
  it('lets every default rule post', () => {
    for (const rule of DEFAULT_RULES) {
      for (const [side, code] of [
        ['DEBIT', rule.debit],
        ['CREDIT', rule.credit],
      ] as const) {
        expect(accounts.has(code), `${rule.key} ${code}`).toBe(true);
        const replaced = rule.source === 'TREASURY_TRANSACTION' && rule.variable === side;
        if (!replaced) expect(isHeading(code), `${rule.key} ${code}`).toBe(false);
      }
    }
  });
  it('types accounts by class', () => {
    expect(['101', '401', '30', '411', '4456', '600', '700'].map(accountType)).toEqual([
      'EQUITY',
      'LIABILITY',
      'ASSET',
      'ASSET',
      'ASSET',
      'EXPENSE',
      'INCOME',
    ]);
  });
});

describe('posting', () => {
  const plan = (more: object = {}) =>
    posted('SALES_DOCUMENT', planOf('sales.document.validated.v1', { ...sale, ...more }));

  it('splits an invoice', () => {
    expect(plan()).toEqual({
      '411': '1478',
      '700': '-1000',
      '706': '-200',
      '44571': '-228',
      '4196': '-50',
    });
  });
  it('mirrors it for an avoir', () => {
    expect(plan({ documentType: 'AVOIR', avoirReason: 'RETURN' })).toEqual({
      '411': '-1478',
      '700': '1000',
      '706': '200',
      '44571': '228',
      '4196': '50',
    });
  });
  it('shows a later discount on 709', () => {
    expect(
      plan({ documentType: 'AVOIR', avoirReason: 'DISCOUNT', packagingDeposit: '0', ttc: '1428' }),
    ).toEqual({
      '411': '-1428',
      '709': '1200',
      '44571': '228',
    });
  });
  it('refuses figures that do not add up', () => {
    expect(() => plan({ ttc: '1479' })).toThrow('accounting.source_unbalanced');
  });
  it('is balanced for any purchase, whatever accounts its charges name', async () => {
    const charge = fc.record({
      accountCode: fc.constantFrom(null, '613', '624', '2183'),
      ht: amount,
    });
    await fc.assert(
      fc.property(
        fc.array(amount, { minLength: 6, maxLength: 6 }),
        fc.array(charge),
        fc.boolean(),
        (a, charges, avoir) => {
          const [
            goodsHt,
            tvaDeductible,
            tvaCapitalGoods,
            tvaNonDeductible,
            stampDuty,
            packagingDeposit,
          ] = a as [string, string, string, string, string, string];
          const lines = buildLines(
            'PURCHASE_DOCUMENT',
            planOf('purchasing.document.validated.v1', {
              date: '2027-01-05',
              number: null,
              label: 'x',
              partnerId: PARTNER,
              partnerName: 'F',
              documentType: avoir ? 'AVOIR_FOURNISSEUR' : 'FACTURE_FOURNISSEUR',
              supplierNumber: null,
              dueDate: null,
              goodsHt,
              charges,
              tvaDeductible,
              tvaCapitalGoods,
              tvaNonDeductible,
              stampDuty,
              packagingDeposit,
              ttc: add(...a, ...charges.map((c) => c.ht)),
            }),
            book,
          );
          expect(sum(lines.map((l) => l.debit)).eq(sum(lines.map((l) => l.credit)))).toBe(true);
          for (const l of lines) expect(l.debit.isZero() !== l.credit.isZero()).toBe(true);
        },
      ),
    );
  });
  it('puts an exchange difference on the foreign supplier, as a loss or as a gain', () => {
    const settled = (value: string) =>
      posted(
        'PURCHASE_DOCUMENT',
        planOf('import.exchange.settled.v1', {
          date: '2027-01-05',
          number: 'IMP-1',
          label: 'x',
          partnerId: PARTNER,
          partnerName: 'Shenzhen Trading',
          amount: value,
        }),
      );
    expect(settled('1500')).toEqual({ '666': '1500', '401': '-1500' });
    expect(settled('-700')).toEqual({ '401': '700', '766': '-700' });
  });
  it('separates the stamp duty from what the client paid', () => {
    expect(cashPlan({})).toEqual({ '531001': '1010', '411': '-1000', '44575': '-10' });
    expect(
      cashPlan({ kind: 'REVERSAL', reversedKind: 'CUSTOMER_RECEIPT', direction: 'OUT' }),
    ).toEqual({
      '531001': '-1010',
      '411': '1000',
      '44575': '10',
    });
    expect(
      cashPlan({ kind: 'CUSTOMER_REFUND', direction: 'OUT', stampDuty: '0', stampCredit: '10' }),
    ).toEqual({
      '531001': '-1010',
      '411': '1000',
      '6457': '10',
    });
  });
  it('sends an expense to the account of its category', () => {
    const expense = { accountCode: '613', ht: '800', tvaDeductible: '152', tvaNonDeductible: '48' };
    expect(cashPlan({ kind: 'EXPENSE', direction: 'OUT', expense })).toEqual({
      '531001': '-1010',
      '613': '800',
      '44566': '152',
      '642': '48',
      '6457': '10',
    });
  });
  it('passes transfers through 581 in both directions, and undoes them', () => {
    const bare = { kind: 'INTERNAL_TRANSFER', stampDuty: '0' };
    expect(cashPlan({ ...bare, direction: 'OUT' })).toEqual({ '531001': '-1010', '581': '1010' });
    expect(cashPlan({ ...bare, direction: 'IN' })).toEqual({ '531001': '1010', '581': '-1010' });
    expect(
      cashPlan({
        kind: 'REVERSAL',
        reversedKind: 'CASH_DIFFERENCE',
        stampDuty: '0',
        direction: 'IN',
      }),
    ).toEqual({
      '531001': '1010',
      '6578': '-1010',
    });
  });
  it('follows stock at cost and undoes it on the same accounts', () => {
    expect(stockPlan('PURCHASE_RECEIPT', '100')).toEqual({ '30': '100', '380': '-100' });
    expect(stockPlan('SALE_ISSUE', '-60')).toEqual({ '30': '-60', '600': '60' });
    expect(stockPlan('SALE_RETURN', '10')).toEqual({ '30': '10', '600': '-10' });
    expect(stockPlan('INVENTORY_COUNT', '-5')).toEqual({ '30': '-5', '6571': '5' });
    expect(stockPlan('REVERSAL', '5', 'INVENTORY_COUNT')).toEqual({ '30': '5', '6571': '-5' });
    expect(stockPlan('TRANSFER_OUT', '-100')).toEqual({});
  });
  it('gives the cost of a van movement to the account of that movement', () => {
    const cost = (valuedType: string, value: string) =>
      posted(
        'STOCK_OPERATION',
        planOf('inventory.operation.validated.v1', {
          date: '2027-01-05',
          number: 'S1',
          label: 'x',
          operationType: 'COST_ASSIGNMENT',
          reversedType: null,
          valuedType,
          value,
          soldValue: '0',
        }),
      );
    expect(cost('SALE_ISSUE', '-60')).toEqual({ '30': '-60', '600': '60' });
    expect(cost('LOSS', '-5')).toEqual({ '30': '-5', '6571': '5' });
    expect(cost('INVENTORY_COUNT', '3')).toEqual({ '30': '3', '7571': '-3' });
  });
  it('gives deposits back, and earns or loses the ones that are written off', () => {
    const plan = (
      side: 'CUSTOMER' | 'SUPPLIER',
      flow: string,
      amount: string,
      accountAmount: string,
      reversedFlow: string | null = null,
    ) =>
      posted(
        'STOCK_OPERATION',
        planOf('inventory.deposit.recorded.v1', {
          date: '2027-01-05',
          number: null,
          label: 'x',
          partnerId: PARTNER,
          partnerName: 'Client',
          side,
          flow,
          reversedFlow,
          amount,
          accountAmount,
        }),
      );
    const returned = { '4196': '50', '411': '-50' };
    expect(plan('CUSTOMER', 'RETURNED_BY_PARTNER', '-50', '-50')).toEqual(returned);
    expect(plan('CUSTOMER', 'REVERSAL', '50', '50', 'RETURNED_BY_PARTNER')).toEqual({
      '4196': '-50',
      '411': '50',
    });
    expect(plan('SUPPLIER', 'RETURNED_TO_PARTNER', '50', '-50')).toEqual({
      '401': '50',
      '4096': '-50',
    });
    expect(plan('CUSTOMER', 'LOSS_CHARGED', '-50', '0')).toEqual({ '4196': '50', '708': '-50' });
    expect(plan('CUSTOMER', 'REVERSAL', '50', '0', 'LOSS_CHARGED')).toEqual({
      '4196': '-50',
      '708': '50',
    });
    expect(plan('SUPPLIER', 'LOSS_CHARGED', '50', '0')).toEqual({ '658': '50', '4096': '-50' });
    expect(plan('CUSTOMER', 'ADJUSTMENT', '50', '0')).toEqual({});
  });
  it('clears the TVA on equipment apart when the G50 is filed', () => {
    const plan = planOf('fiscal.g50.filed.v1', {
      date: '2027-02-15',
      number: 'G1',
      label: 'x',
      period: '2027-01',
      tvaCollected: '190',
      tvaDeductible: '100',
      tvaDeductibleCapitalGoods: '30',
      tvaRegularisation: '0',
      creditBroughtForward: '0',
      creditCarriedForward: '0',
      tvaPayable: '90',
      stampDuty: '0',
      irgSalaries: '0',
      otherPayable: '0',
      totalPayable: '90',
    });
    expect(posted('TAX_FILING', plan)).toEqual({
      '44571': '190',
      '44566': '-70',
      '44562': '-30',
      '4455': '-90',
    });
  });
  it('posts a payroll run', () => {
    const plan = planOf('payroll.run.validated.v1', {
      date: '2027-01-31',
      number: 'P1',
      label: 'x',
      year: 2027,
      month: 1,
      gross: '100000',
      irg: '12000',
      otherDeductions: '5000',
      net: '74000',
      contributions: [{ fund: 'CNAS', employee: '9000', employer: '26000' }],
      earningsByAccount: [
        { accountCode: null, amount: '90000' },
        { accountCode: '638', amount: '10000' },
      ],
      otherChargesByAccount: [
        { accountCode: null, amount: '700' },
        { accountCode: '636', amount: '300' },
      ],
    });
    expect(posted('PAYROLL_RUN', plan)).toEqual({
      '631': '90000',
      '638': '10000',
      '637': '700',
      '636': '300',
      '428': '-1000',
      '6351': '26000',
      '421': '-74000',
      '425': '-5000',
      '431': '-35000',
      '4421': '-12000',
    });
  });
});

describe('the calendar', () => {
  it('cuts a year into twelve months without a hole', () => {
    const p = yearPeriods('2027-07-01');
    expect(p[0]).toEqual({ periodNo: 1, startsOn: '2027-07-01', endsOn: '2027-07-31' });
    expect(p[7]).toMatchObject({ startsOn: '2028-02-01', endsOn: '2028-02-29' });
    expect(yearLabel('2027-07-01')).toBe('2027-2028');
    expect(yearLabel('2027-01-01')).toBe('2027');
    expect(yearStartOn('2027-03-15', 7)).toBe('2026-07-01');
    expect(yearStartOn('2027-07-01', 7)).toBe('2027-07-01');
    expect(entryNumber('VTE', '2027-01-01', 12n)).toBe('VTE-2027-01-000012');
  });
});

describe('lettrage', () => {
  const l = (id: string, debit: string, credit: string, reference: string | null = null) => ({
    id,
    debit,
    credit,
    reference,
  });
  it('matches by reference, then by an amount that is unique, then the rest at zero', () => {
    expect(
      autoMatches([
        l('a', '100', '0', 'F1'),
        l('b', '0', '60', 'F1'),
        l('c', '0', '40', 'F1'),
        l('d', '70', '0'),
        l('e', '0', '70'),
        l('f', '30', '0'),
        l('g', '20', '0'),
        l('h', '0', '50'),
      ]),
    ).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e'],
      ['f', 'g', 'h'],
    ]);
  });
  it('leaves two equal invoices to a person', () => {
    expect(autoMatches([l('a', '70', '0'), l('b', '70', '0'), l('c', '0', '70')])).toEqual([]);
  });
  it('counts letters', () => {
    expect([null, 'AA', 'AZ', 'ZZ', 'AAZ'].map(nextLetter)).toEqual([
      'AA',
      'AB',
      'BA',
      'AAA',
      'ABA',
    ]);
  });
});

describe('the reports', () => {
  /** Any accounts with any amounts, closed by one line that balances them. */
  const books = fc
    .array(
      fc.record({
        code: fc.constantFrom(...SCF_CHART.map((a) => a.code).filter((c) => !isHeading(c))),
        partnerId: fc.constantFrom(null, 'p1', 'p2'),
        net: fc.integer({ min: -(10 ** 9), max: 10 ** 9 }).map((n) => D(String(n)).div(100)),
      }),
      { maxLength: 40 },
    )
    .map((rows): AccountBalance[] => [
      ...rows,
      { code: '512001', partnerId: null, net: rows.reduce((t, r) => t.minus(r.net), ZERO) },
    ]);

  it('keep assets equal to liabilities for any balanced books', async () => {
    await fc.assert(
      fc.property(books, (rows) => {
        const { assets, liabilities, difference } = bilan(rows, rows);
        expect(difference).toBe('0.0000');
        expect(assets.at(-1)!.amount).toBe(liabilities.at(-1)!.previous);
        const shown = liabilities.find((l) => l.key === 'L.RESULT')!.amount;
        expect(shown).toBe(toAmount(netResult(rows)));
        expect(incomeStatement(rows, null).at(-1)!.amount).toBe(shown);
      }),
    );
  });
  it('shows a client who paid too much as a debt', () => {
    const { assets, liabilities } = bilan(
      [
        { code: '411', partnerId: 'p1', net: D('100') },
        { code: '411', partnerId: 'p2', net: D('-30') },
        { code: '700', partnerId: null, net: D('-70') },
      ],
      null,
    );
    expect(assets.find((l) => l.key === 'A.CUSTOMERS')!.amount).toBe('100.0000');
    expect(liabilities.find((l) => l.key === 'L.OTHER_DEBTS')!.amount).toBe('30.0000');
  });
  it('add up columns under headings', () => {
    const row = (code: string, debit: string, credit: string) => ({
      code,
      ...sixColumns([{ bucket: 'MOVE', debit, credit }]),
    });
    const rows = [
      row('411', '100', '0'),
      row('44571', '0', '19'),
      row('44575', '0', '1'),
      row('700', '0', '80'),
    ];
    const names = new Map([...accounts].map(([code, a]) => [code, a]));
    const three = presentRows(rows, names, '3');
    expect(three.map((r) => r.code)).toEqual(['411', '445', '4', '700', '7']);
    expect(three.find((r) => r.code === '445')).toMatchObject({
      credit: '20.0000',
      closingCredit: '20.0000',
    });
    expect(addColumns(rows)).toMatchObject({ debit: '100.0000', credit: '100.0000' });
  });
  it('write amounts for Excel without rounding, and disarm formulas', () => {
    expect(['1250.5000', '-3.0000', '0.1234', '7.1200'].map(csvAmount)).toEqual([
      '1250,50',
      '-3,00',
      '0,1234',
      '7,12',
    ]);
    expect(csvText('=1+1')).toBe("'=1+1");
    expect(csvText('a;"b"')).toBe('"a;""b"""');
  });
});
