import type { api } from '@zaki/contracts';

export type PostingSource = api.PostingSource;

export const JOURNALS = [
  { code: 'VTE', kind: 'SALES', fr: 'Ventes', ar: 'المبيعات' },
  { code: 'ACH', kind: 'PURCHASES', fr: 'Achats', ar: 'المشتريات' },
  { code: 'STK', kind: 'OD', fr: 'Stocks', ar: 'المخزونات' },
  { code: 'CAI', kind: 'CASH', fr: 'Caisse', ar: 'الصندوق' },
  { code: 'BNQ', kind: 'BANK', fr: 'Banque', ar: 'البنك' },
  { code: 'PAI', kind: 'PAYROLL', fr: 'Paie', ar: 'الأجور' },
  { code: 'OD', kind: 'OD', fr: 'Opérations diverses', ar: 'عمليات مختلفة' },
  { code: 'AN', kind: 'OPENING', fr: 'À nouveaux', ar: 'أرصدة الافتتاح' },
] as const;
export type JournalCode = (typeof JOURNALS)[number]['code'];

export interface DefaultRule {
  readonly source: PostingSource;
  readonly key: string;
  readonly journal: JournalCode;
  readonly debit: string;
  readonly credit: string;
  /** This side is replaced by the account of the cashbox, of the bank or of the expense. */
  readonly variable?: 'DEBIT' | 'CREDIT';
}

const group = (
  source: PostingSource,
  journal: JournalCode,
  rows: readonly (readonly [string, string, string, ('DEBIT' | 'CREDIT')?])[],
): DefaultRule[] =>
  rows.map(([key, debit, credit, variable]) => ({
    source,
    key,
    journal,
    debit,
    credit,
    ...(variable ? { variable } : {}),
  }));

/**
 * Where each part of an operation goes. A company may change the accounts, never the keys.
 * A negative amount swaps both sides, so an avoir and a reversal need no rule of their own.
 */
export const DEFAULT_RULES: readonly DefaultRule[] = [
  ...group('SALES_DOCUMENT', 'VTE', [
    ['GOODS', '411', '700'],
    ['SERVICES', '411', '706'],
    ['TVA', '411', '44571'],
    ['PACKAGING', '411', '4196'],
    ['DISCOUNT', '709', '411'],
    // Delivered and not invoiced at the end of a month. The TVA is not claimed by any invoice yet.
    ['TO_INVOICE_GOODS', '418', '700'],
    ['TO_INVOICE_SERVICES', '418', '706'],
    ['TO_INVOICE_TVA', '418', '4458'],
  ]),
  ...group('PURCHASE_DOCUMENT', 'ACH', [
    ['GOODS', '380', '401'],
    ['CHARGE', '607', '401', 'DEBIT'],
    ['TVA', '44566', '401'],
    ['TVA_CAPITAL_GOODS', '44562', '401'],
    ['TVA_NOT_DEDUCTIBLE', '642', '401'],
    ['STAMP', '6457', '401'],
    ['PACKAGING', '4096', '401'],
    ['EXCHANGE_LOSS', '666', '401'],
    ['EXCHANGE_GAIN', '401', '766'],
  ]),
  ...group('STOCK_OPERATION', 'STK', [
    ['RECEIPT', '30', '380'],
    ['ISSUE', '600', '30'],
    ['SHORTAGE', '6571', '30'],
    ['SURPLUS', '30', '7571'],
    ['OPENING', '30', '471'],
    ['REVALUATION', '30', '380'],
    ['REVALUATION_SOLD', '600', '380'],
    ['DEPOSIT_CLIENT', '411', '4196'],
    ['DEPOSIT_SUPPLIER', '4096', '401'],
    ['DEPOSIT_KEPT', '4196', '708'],
    ['DEPOSIT_LOST', '658', '4096'],
  ]),
  // The journal is CAI or BNQ, by the account that moves.
  ...group('TREASURY_TRANSACTION', 'BNQ', [
    ['CUSTOMER_RECEIPT', '531', '411', 'DEBIT'],
    ['STAMP_RECEIVED', '531', '44575', 'DEBIT'],
    ['CUSTOMER_REFUND', '411', '531', 'CREDIT'],
    ['STAMP_GIVEN_BACK', '6457', '531', 'CREDIT'],
    ['SUPPLIER_PAYMENT', '401', '512', 'CREDIT'],
    ['SUPPLIER_REFUND', '512', '401', 'DEBIT'],
    ['EXPENSE', '628', '531', 'CREDIT'],
    ['EXPENSE_TVA', '44566', '531', 'CREDIT'],
    ['EXPENSE_TVA_NOT_DEDUCTIBLE', '642', '531', 'CREDIT'],
    ['EXPENSE_STAMP', '6457', '531', 'CREDIT'],
    ['TRANSFER', '512', '581', 'DEBIT'],
    ['CHECK_BOUNCED', '411', '512', 'CREDIT'],
    ['BANK_FEE', '627', '512', 'CREDIT'],
    ['PAYROLL', '421', '512', 'CREDIT'],
    ['TAX_PAYMENT', '4455', '512', 'CREDIT'],
    ['CASH_SURPLUS', '531', '7578', 'DEBIT'],
    ['CASH_SHORTAGE', '6578', '531', 'CREDIT'],
    ['OPENING', '512', '471', 'DEBIT'],
    ['OTHER', '512', '471', 'DEBIT'],
  ]),
  ...group('PAYROLL_RUN', 'PAI', [
    ['GROSS', '631', '421', 'DEBIT'],
    ['EMPLOYEE_CNAS', '421', '431'],
    ['EMPLOYEE_CACOBATPH', '421', '432'],
    ['IRG', '421', '4421'],
    ['OTHER_DEDUCTIONS', '421', '425'],
    ['EMPLOYER_CNAS', '6351', '431'],
    ['EMPLOYER_CACOBATPH', '6355', '432'],
    ['OTHER_CHARGE', '637', '428', 'DEBIT'],
  ]),
  ...group('TAX_FILING', 'OD', [
    ['TVA_COLLECTED', '44571', '4455'],
    ['TVA_DEDUCTIBLE', '4455', '44566'],
    ['TVA_CAPITAL_GOODS', '4455', '44562'],
    ['TVA_REGULARISATION', '642', '4455'],
    ['CREDIT_BROUGHT_FORWARD', '4455', '44568'],
    ['CREDIT_CARRIED_FORWARD', '44568', '4455'],
    ['STAMP', '44575', '4455'],
    ['IRG', '4421', '4455'],
    ['OTHER', '447', '4455'],
  ]),
];

export const ruleId = (source: string, key: string): string => `${source}.${key}`;
export const RULES: ReadonlyMap<string, DefaultRule> = new Map(
  DEFAULT_RULES.map((rule) => [ruleId(rule.source, rule.key), rule]),
);
