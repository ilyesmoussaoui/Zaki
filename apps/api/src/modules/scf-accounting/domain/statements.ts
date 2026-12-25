import { D, sum, toAmount, ZERO, type Decimal } from './amounts.js';

/**
 * Bilan and compte de résultat par nature, in the layout of the order of 26 July 2008. Every
 * account of classes 1 to 5 lands on exactly one line, so assets equal liabilities whenever
 * the entries balance. Open points for an accountant: docs/spec/accounting-scf.md.
 */
export interface AccountBalance {
  readonly code: string;
  /** For accounts 40 to 47: a client who paid too much is a debt, never a negative asset. */
  readonly partnerId: string | null;
  /** Debit minus credit. */
  readonly net: Decimal;
}
export interface FinancialLine {
  readonly key: string;
  readonly level: 'HEADING' | 'LINE' | 'SUBTOTAL' | 'TOTAL';
  readonly gross: string | null;
  readonly depreciation: string | null;
  readonly amount: string | null;
  readonly previous: string | null;
  readonly accounts: { code: string; amount: string }[];
}

const starts = (code: string, ...prefixes: string[]) => prefixes.some((p) => code.startsWith(p));

interface Place {
  readonly line: string;
  readonly column: 'GROSS' | 'DEPRECIATION' | 'LIABILITY';
}
const gross = (line: string): Place => ({ line, column: 'GROSS' });
const worn = (line: string): Place => ({ line, column: 'DEPRECIATION' });
const owed = (line: string): Place => ({ line, column: 'LIABILITY' });

/** Where a balance is shown. The result of the year stands for classes 6 and 7. */
export function placeOf(code: string, net: Decimal): Place {
  const debit = net.gt(0);
  switch (code[0]) {
    case '1':
      if (starts(code, '101', '108')) return owed('L.CAPITAL');
      if (starts(code, '109')) return owed('L.UNCALLED');
      if (starts(code, '105')) return owed('L.REVALUATION');
      if (starts(code, '107')) return owed('L.EQUIVALENCE');
      if (starts(code, '10')) return owed('L.RESERVES');
      if (starts(code, '11', '12')) return owed('L.RETAINED');
      if (starts(code, '133')) return gross('A.DEFERRED_TAX');
      if (starts(code, '134', '155')) return owed('L.DEFERRED_TAX');
      if (starts(code, '13', '15')) return owed('L.PROVISIONS');
      if (starts(code, '18')) return owed('L.LIAISON');
      return owed('L.LOANS');
    case '2':
      if (starts(code, '207')) return gross('A.GOODWILL');
      if (starts(code, '2807', '2907')) return worn('A.GOODWILL');
      if (starts(code, '20')) return gross('A.INTANGIBLE');
      if (starts(code, '280', '290')) return worn('A.INTANGIBLE');
      if (starts(code, '229')) return owed('L.OTHER_LONG_TERM');
      if (starts(code, '211', '212')) return gross('A.LAND');
      if (starts(code, '2811', '2812', '2911', '2912')) return worn('A.LAND');
      if (starts(code, '213')) return gross('A.BUILDINGS');
      if (starts(code, '2813', '2913')) return worn('A.BUILDINGS');
      if (starts(code, '22')) return gross('A.CONCESSIONS');
      if (starts(code, '282', '292')) return worn('A.CONCESSIONS');
      if (starts(code, '23')) return gross('A.IN_PROGRESS');
      if (starts(code, '293')) return worn('A.IN_PROGRESS');
      if (starts(code, '265')) return gross('A.EQUITY_METHOD');
      if (starts(code, '269')) return owed('L.OTHER_DEBTS');
      if (starts(code, '26')) return gross('A.PARTICIPATIONS');
      if (starts(code, '296')) return worn('A.PARTICIPATIONS');
      if (starts(code, '271', '272', '273')) return gross('A.SECURITIES');
      if (starts(code, '297')) return worn('A.SECURITIES');
      if (starts(code, '27')) return gross('A.LOANS');
      if (starts(code, '298')) return worn('A.LOANS');
      return starts(code, '28', '29') ? worn('A.OTHER_TANGIBLE') : gross('A.OTHER_TANGIBLE');
    case '3':
      return starts(code, '39') ? worn('A.STOCKS') : gross('A.STOCKS');
    case '4':
      if (starts(code, '491')) return worn('A.CUSTOMERS');
      if (starts(code, '49')) return worn('A.OTHER_DEBTORS');
      if (starts(code, '419')) return owed('L.OTHER_DEBTS');
      if (starts(code, '41')) return debit ? gross('A.CUSTOMERS') : owed('L.OTHER_DEBTS');
      if (starts(code, '409')) return gross('A.OTHER_DEBTORS');
      if (starts(code, '40')) return debit ? gross('A.OTHER_DEBTORS') : owed('L.SUPPLIERS');
      if (starts(code, '444', '445', '447')) return debit ? gross('A.TAXES') : owed('L.TAXES');
      if (starts(code, '48')) return debit ? gross('A.OTHER_RECEIVABLES') : owed('L.OTHER_DEBTS');
      return debit ? gross('A.OTHER_DEBTORS') : owed('L.OTHER_DEBTS');
    case '5':
      if (starts(code, '509')) return owed('L.OTHER_DEBTS');
      if (starts(code, '50')) return gross('A.INVESTMENTS');
      if (starts(code, '519')) return owed('L.CASH');
      if (starts(code, '59')) return worn('A.CASH');
      return debit ? gross('A.CASH') : owed('L.CASH');
    default:
      return owed('L.RESULT');
  }
}

interface Figures {
  readonly gross: Decimal;
  readonly depreciation: Decimal;
  readonly amount: Decimal;
  readonly accounts: Map<string, Decimal>;
}
const none = (): Figures => ({
  gross: ZERO,
  depreciation: ZERO,
  amount: ZERO,
  accounts: new Map(),
});

function spread(balances: readonly AccountBalance[]): Map<string, Figures> {
  const lines = new Map<string, Figures>();
  for (const { code, net } of balances) {
    if (net.isZero()) continue;
    const { line, column } = placeOf(code, net);
    const f = lines.get(line) ?? none();
    const amount = column === 'LIABILITY' ? net.negated() : net;
    f.accounts.set(code, (f.accounts.get(code) ?? ZERO).plus(amount));
    lines.set(line, {
      gross: column === 'GROSS' ? f.gross.plus(net) : f.gross,
      depreciation: column === 'DEPRECIATION' ? f.depreciation.minus(net) : f.depreciation,
      amount: f.amount.plus(amount),
      accounts: f.accounts,
    });
  }
  return lines;
}

type Layout = readonly (
  | { readonly heading: string }
  | { readonly line: string }
  | { readonly total: string; readonly of: readonly string[]; readonly level: 'SUBTOTAL' | 'TOTAL' }
)[];
const line = (key: string) => ({ line: key });
const total = (key: string, of: readonly string[], level: 'SUBTOTAL' | 'TOTAL' = 'SUBTOTAL') => ({
  total: key,
  of,
  level,
});

const LONG_TERM_ASSETS = [
  'A.GOODWILL',
  'A.INTANGIBLE',
  'A.LAND',
  'A.BUILDINGS',
  'A.OTHER_TANGIBLE',
  'A.CONCESSIONS',
  'A.IN_PROGRESS',
  'A.EQUITY_METHOD',
  'A.PARTICIPATIONS',
  'A.SECURITIES',
  'A.LOANS',
  'A.DEFERRED_TAX',
];
const CURRENT_ASSETS = [
  'A.STOCKS',
  'A.CUSTOMERS',
  'A.OTHER_DEBTORS',
  'A.TAXES',
  'A.OTHER_RECEIVABLES',
  'A.INVESTMENTS',
  'A.CASH',
];
const ASSETS: Layout = [
  { heading: 'A.LONG_TERM' },
  ...LONG_TERM_ASSETS.map(line),
  total('A.TOTAL_LONG_TERM', LONG_TERM_ASSETS),
  { heading: 'A.CURRENT' },
  ...CURRENT_ASSETS.map(line),
  total('A.TOTAL_CURRENT', CURRENT_ASSETS),
  total('A.TOTAL', [...LONG_TERM_ASSETS, ...CURRENT_ASSETS], 'TOTAL'),
];
const EQUITY = [
  'L.CAPITAL',
  'L.UNCALLED',
  'L.RESERVES',
  'L.REVALUATION',
  'L.EQUIVALENCE',
  'L.RESULT',
  'L.RETAINED',
  'L.LIAISON',
];
const LONG_TERM_DEBTS = ['L.LOANS', 'L.DEFERRED_TAX', 'L.OTHER_LONG_TERM', 'L.PROVISIONS'];
const CURRENT_DEBTS = ['L.SUPPLIERS', 'L.TAXES', 'L.OTHER_DEBTS', 'L.CASH'];
const LIABILITIES: Layout = [
  { heading: 'L.EQUITY' },
  ...EQUITY.map(line),
  total('L.TOTAL_EQUITY', EQUITY),
  { heading: 'L.LONG_TERM' },
  ...LONG_TERM_DEBTS.map(line),
  total('L.TOTAL_LONG_TERM', LONG_TERM_DEBTS),
  { heading: 'L.CURRENT' },
  ...CURRENT_DEBTS.map(line),
  total('L.TOTAL_CURRENT', CURRENT_DEBTS),
  total('L.TOTAL', [...EQUITY, ...LONG_TERM_DEBTS, ...CURRENT_DEBTS], 'TOTAL'),
];

function add(of: readonly string[], lines: ReadonlyMap<string, Figures>): Figures {
  const all = of.map((key) => lines.get(key) ?? none());
  return {
    gross: sum(all.map((f) => f.gross)),
    depreciation: sum(all.map((f) => f.depreciation)),
    amount: sum(all.map((f) => f.amount)),
    accounts: new Map(),
  };
}
const accountList = (accounts: ReadonlyMap<string, Decimal>) =>
  [...accounts]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([code, amount]) => ({ code, amount: toAmount(amount) }));

function fill(
  layout: Layout,
  now: ReadonlyMap<string, Figures>,
  before: ReadonlyMap<string, Figures> | null,
  withGross: boolean,
): FinancialLine[] {
  return layout.map((row): FinancialLine => {
    if ('heading' in row) {
      return {
        key: row.heading,
        level: 'HEADING',
        gross: null,
        depreciation: null,
        amount: null,
        previous: null,
        accounts: [],
      };
    }
    const of = 'line' in row ? [row.line] : row.of;
    const figures = add(of, now);
    return {
      key: 'line' in row ? row.line : row.total,
      level: 'line' in row ? 'LINE' : row.level,
      gross: withGross ? toAmount(figures.gross) : null,
      depreciation: withGross ? toAmount(figures.depreciation) : null,
      amount: toAmount(figures.amount),
      previous: before ? toAmount(add(of, before).amount) : null,
      accounts: 'line' in row ? accountList(now.get(row.line)?.accounts ?? new Map()) : [],
    };
  });
}

export function bilan(
  now: readonly AccountBalance[],
  before: readonly AccountBalance[] | null,
): { assets: FinancialLine[]; liabilities: FinancialLine[]; difference: string } {
  const lines = spread(now);
  const previous = before ? spread(before) : null;
  const assets = fill(ASSETS, lines, previous, true);
  const liabilities = fill(LIABILITIES, lines, previous, false);
  const last = (rows: FinancialLine[]) => D(rows.at(-1)?.amount ?? '0');
  return { assets, liabilities, difference: toAmount(last(assets).minus(last(liabilities))) };
}

// Compte de résultat par nature -------------------------------------------------------

type IncomeStep =
  /** Accounts, and whether the line adds to the result or is taken from it. */
  | { readonly key: string; readonly take: readonly string[]; readonly side: 'INCOME' | 'EXPENSE' }
  | {
      readonly key: string;
      readonly plus: readonly string[];
      readonly minus: readonly string[];
      readonly level: 'SUBTOTAL' | 'TOTAL';
    };
const income = (key: string, ...take: string[]): IncomeStep => ({ key, take, side: 'INCOME' });
const expense = (key: string, ...take: string[]): IncomeStep => ({ key, take, side: 'EXPENSE' });
const result = (
  key: string,
  plus: readonly string[],
  minus: readonly string[] = [],
  level: 'SUBTOTAL' | 'TOTAL' = 'SUBTOTAL',
): IncomeStep => ({ key, plus, minus, level });

const INCOME: readonly IncomeStep[] = [
  income('T.SALES', '70'),
  income('T.STOCK_CHANGE', '72'),
  income('T.CAPITALISED', '73'),
  income('T.SUBSIDIES', '74'),
  result('T.I', ['T.SALES', 'T.STOCK_CHANGE', 'T.CAPITALISED', 'T.SUBSIDIES']),
  expense('T.PURCHASES', '60'),
  expense('T.SERVICES', '61', '62'),
  result('T.II', ['T.PURCHASES', 'T.SERVICES']),
  result('T.III', ['T.I'], ['T.II']),
  expense('T.STAFF', '63'),
  expense('T.TAXES', '64'),
  result('T.IV', ['T.III'], ['T.STAFF', 'T.TAXES']),
  income('T.OTHER_INCOME', '75'),
  expense('T.OTHER_EXPENSES', '65'),
  expense('T.DEPRECIATION', '68'),
  income('T.REVERSALS', '78'),
  result('T.V', ['T.IV', 'T.OTHER_INCOME', 'T.REVERSALS'], ['T.OTHER_EXPENSES', 'T.DEPRECIATION']),
  income('T.FINANCIAL_INCOME', '76'),
  expense('T.FINANCIAL_EXPENSES', '66'),
  result('T.VI', ['T.FINANCIAL_INCOME'], ['T.FINANCIAL_EXPENSES']),
  result('T.VII', ['T.V', 'T.VI']),
  expense('T.TAX_DUE', '690', '691', '694', '695', '696', '697', '698', '699'),
  expense('T.TAX_DEFERRED', '692', '693'),
  result('T.TOTAL_INCOME', ['T.I', 'T.OTHER_INCOME', 'T.REVERSALS', 'T.FINANCIAL_INCOME']),
  result('T.TOTAL_EXPENSES', [
    'T.II',
    'T.STAFF',
    'T.TAXES',
    'T.OTHER_EXPENSES',
    'T.DEPRECIATION',
    'T.FINANCIAL_EXPENSES',
    'T.TAX_DUE',
    'T.TAX_DEFERRED',
  ]),
  result('T.VIII', ['T.TOTAL_INCOME'], ['T.TOTAL_EXPENSES']),
  income('T.EXTRAORDINARY_INCOME', '77'),
  expense('T.EXTRAORDINARY_EXPENSES', '67'),
  result('T.IX', ['T.EXTRAORDINARY_INCOME'], ['T.EXTRAORDINARY_EXPENSES']),
  result('T.X', ['T.VIII', 'T.IX'], [], 'TOTAL'),
];

function incomeFigures(balances: readonly AccountBalance[]) {
  const amounts = new Map<string, { amount: Decimal; accounts: Map<string, Decimal> }>();
  for (const step of INCOME) {
    if ('take' in step) {
      const accounts = new Map<string, Decimal>();
      for (const { code, net } of balances) {
        if (net.isZero() || !starts(code, ...step.take)) continue;
        const amount = step.side === 'INCOME' ? net.negated() : net;
        accounts.set(code, (accounts.get(code) ?? ZERO).plus(amount));
      }
      amounts.set(step.key, { amount: sum(accounts.values()), accounts });
    } else {
      const of = (keys: readonly string[]) => sum(keys.map((k) => amounts.get(k)?.amount ?? ZERO));
      amounts.set(step.key, { amount: of(step.plus).minus(of(step.minus)), accounts: new Map() });
    }
  }
  return amounts;
}

export function incomeStatement(
  now: readonly AccountBalance[],
  before: readonly AccountBalance[] | null,
): FinancialLine[] {
  const figures = incomeFigures(now);
  const previous = before ? incomeFigures(before) : null;
  return INCOME.map((step) => ({
    key: step.key,
    level: 'take' in step ? 'LINE' : step.level,
    gross: null,
    depreciation: null,
    amount: toAmount(figures.get(step.key)?.amount ?? ZERO),
    previous: previous ? toAmount(previous.get(step.key)?.amount ?? ZERO) : null,
    accounts: accountList(figures.get(step.key)?.accounts ?? new Map()),
  }));
}

/** Profit is positive. */
export const netResult = (balances: readonly AccountBalance[]): Decimal =>
  sum(balances.filter((b) => starts(b.code, '6', '7')).map((b) => b.net)).negated();
