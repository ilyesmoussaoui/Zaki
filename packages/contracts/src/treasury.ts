import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { fileAnswer } from './files.js';
import { gated } from './gating.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  pageOf,
  pageQuery,
  positiveDecimalString,
  rateString,
  reason,
  uuid,
  version,
} from './primitives.js';

/** Money that changes hands: above zero, and never finer than a centime. */
export const cashAmount = z.string().regex(/^(?=.*[1-9])\d{1,14}(\.\d{1,2}0{0,2})?$/, 'amount');
const label = z.string().trim().min(2).max(240);
const reference = z.string().trim().min(1).max(120);
const count = z.int().nonnegative();
const flagQuery = z.enum(['true', 'false']).transform((v) => v === 'true');
const period = { from: fiscalDate.optional(), to: fiscalDate.optional() };
const portfolio = { module: 'wholesale_core', flag: 'enable_check_portfolio' } as const;

export const partnerSummary = z.object({ id: uuid, code: z.string(), name: z.string() });
const personName = z.string().nullable();

// Cashboxes and bank accounts ---------------------------------------------------------

export const treasuryAccountKind = z.enum([
  'CASHBOX',
  'VAN_CASHBOX',
  'BANK',
  'CCP',
  'CHECK_PORTFOLIO',
]);
export const treasuryAccount = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  nameAr: z.string().nullable(),
  kind: treasuryAccountKind,
  establishmentId: uuid.nullable(),
  responsibleId: uuid.nullable(),
  bankName: z.string().nullable(),
  agency: z.string().nullable(),
  rib: z.string().nullable(),
  iban: z.string().nullable(),
  allowNegative: z.boolean(),
  archived: z.boolean(),
  version,
  balance: decimalString,
  /** Cashboxes only. */
  lastClosedOn: fiscalDate.nullable(),
  /** Oldest day with movements and no closing, when it is before today. */
  overdueClosing: fiscalDate.nullable(),
});
export type TreasuryAccount = z.infer<typeof treasuryAccount>;

const accountDetails = {
  name: z.string().trim().min(2).max(160),
  nameAr: z.string().trim().min(2).max(160).nullable().optional(),
  establishmentId: uuid.nullable().optional(),
  responsibleId: uuid.nullable().optional(),
  bankName: z.string().trim().min(2).max(120).nullable().optional(),
  agency: z.string().trim().min(1).max(120).nullable().optional(),
  rib: z
    .string()
    .regex(/^\d{20}$/, 'rib')
    .nullable()
    .optional(),
  iban: z
    .string()
    .regex(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, 'iban')
    .nullable()
    .optional(),
  /** An overdraft. Refused on a cashbox. */
  allowNegative: z.boolean().optional(),
};

export const treasuryTransactionKind = z.enum([
  'OPENING',
  'CUSTOMER_RECEIPT',
  'CUSTOMER_REFUND',
  'SUPPLIER_PAYMENT',
  'SUPPLIER_REFUND',
  'EXPENSE',
  'INTERNAL_TRANSFER',
  'CHECK_DEPOSIT',
  'CHECK_BOUNCED',
  'BANK_FEE',
  'PAYROLL',
  'TAX_PAYMENT',
  'CASH_DIFFERENCE',
  'OTHER',
  'REVERSAL',
]);
export const treasuryDirection = z.enum(['IN', 'OUT']);
/** How money moves. `ON_CREDIT` and `MIXED` describe an invoice, not a payment. */
export const paymentMethod = z.enum([
  'CASH',
  'CHECK',
  'DRAFT',
  'BANK_TRANSFER',
  'CARD',
  'CASH_BANK_DEPOSIT',
]);
export type PaymentMethod = z.infer<typeof paymentMethod>;

export const treasuryMovement = z.object({
  id: uuid,
  accountId: uuid,
  accountName: z.string(),
  kind: treasuryTransactionKind,
  direction: treasuryDirection,
  mode: paymentMethod,
  /** Always positive. Includes the stamp duty. */
  amount: decimalString,
  stampDuty: decimalString,
  balanceAfter: decimalString,
  /** The cash day. After a closing it is the next day. */
  date: fiscalDate,
  occurredAt: instant,
  label: z.string(),
  reference: z.string().nullable(),
  paymentId: uuid.nullable(),
  instrumentId: uuid.nullable(),
  closingId: uuid.nullable(),
  reversesId: uuid.nullable(),
  createdBy: personName,
  sequenceNo: z.string(),
  recordHash: z.string(),
});

const readAccounts = { audience: 'tenant', permission: 'treasury.account.read' } as const;
const manageAccounts = { audience: 'tenant', permission: 'treasury.account.manage' } as const;

export const treasuryAccounts = {
  list: endpoint({
    id: 'treasuryAccounts.list',
    method: 'GET',
    path: '/api/v1/treasury-accounts',
    access: readAccounts,
    query: z.strictObject({
      kind: treasuryAccountKind.optional(),
      archived: flagQuery.optional(),
    }),
    response: z.object({ items: z.array(treasuryAccount) }),
  }),
  get: endpoint({
    id: 'treasuryAccounts.get',
    method: 'GET',
    path: '/api/v1/treasury-accounts/:id',
    access: readAccounts,
    params: idParams,
    response: treasuryAccount,
  }),
  /** The portfolio of checks creates itself with the first check. A van gets its own cashbox. */
  create: endpoint({
    id: 'treasuryAccounts.create',
    method: 'POST',
    path: '/api/v1/treasury-accounts',
    access: manageAccounts,
    body: z.strictObject({
      ...accountDetails,
      code: z
        .string()
        .trim()
        .regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/),
      kind: z.enum(['CASHBOX', 'BANK', 'CCP']),
      /** Recorded as the first movement, and hashed. Negative only with an overdraft. */
      openingBalance: decimalString.optional(),
    }),
    response: treasuryAccount,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'treasuryAccounts.update',
    method: 'PATCH',
    path: '/api/v1/treasury-accounts/:id',
    access: manageAccounts,
    params: idParams,
    body: z.strictObject({
      ...accountDetails,
      name: accountDetails.name.optional(),
      version,
    }),
    response: treasuryAccount,
  }),
  /** Refused while it holds money or has a day to close. */
  archive: endpoint({
    id: 'treasuryAccounts.archive',
    method: 'POST',
    path: '/api/v1/treasury-accounts/:id/archive',
    access: manageAccounts,
    params: idParams,
    body: z.strictObject({ version }),
    response: treasuryAccount,
  }),
};

export const treasuryMovements = {
  /** Newest first. */
  list: endpoint({
    id: 'treasuryMovements.list',
    method: 'GET',
    path: '/api/v1/treasury-movements',
    access: readAccounts,
    query: pageQuery.extend({
      ...period,
      accountId: uuid.optional(),
      kind: treasuryTransactionKind.optional(),
      direction: treasuryDirection.optional(),
    }),
    response: pageOf(treasuryMovement),
  }),
};

export const treasuryTransfers = {
  /** Cash taken to the bank, or a float given to another cashbox. */
  create: endpoint({
    id: 'treasuryTransfers.create',
    method: 'POST',
    path: '/api/v1/treasury-transfers',
    access: { audience: 'tenant', permission: 'treasury.transfer.create' },
    body: z.strictObject({
      fromAccountId: uuid,
      toAccountId: uuid,
      amount: cashAmount,
      /** For example the number of the bank deposit slip. */
      reference: reference.optional(),
      label: label.optional(),
    }),
    response: z.object({ transferId: uuid, out: treasuryMovement, in: treasuryMovement }),
    status: 201,
    idempotent: true,
  }),
};

// Payments ----------------------------------------------------------------------------

export const ledgerSide = z.enum(['CUSTOMER', 'SUPPLIER']);
/** Something still owed: an invoice, an opening balance, a bounced check. */
export const payableItem = z.object({
  entryId: uuid,
  documentId: uuid.nullable(),
  /** Document number, or the reference of an entry without a document. */
  reference: z.string().nullable(),
  date: fiscalDate,
  dueDate: fiscalDate.nullable(),
  overdueDays: count,
  total: decimalString,
  left: decimalString,
});

export const instrumentKind = z.enum(['CHEQUE', 'EFFET']);
const instrumentInput = z.strictObject({
  /** The number is the part's `reference`. */
  bankName: z.string().trim().min(2).max(120),
  drawerName: z.string().trim().min(2).max(200).optional(),
  drawerRib: z
    .string()
    .regex(/^\d{20}$/, 'rib')
    .optional(),
  issuedOn: fiscalDate,
  dueDate: fiscalDate,
  scanFileId: uuid.optional(),
});

/** One method inside a payment. A split payment has several. */
const partBase = {
  mode: paymentMethod,
  /**
   * Cashbox for `CASH`, bank account for the others. Left out for a check or draft that enters
   * the portfolio.
   */
  accountId: uuid.optional(),
  /** Required for every method except `CASH`: check, transfer, authorisation or slip number. */
  reference: reference.optional(),
  /** Puts a `CHECK` or `DRAFT` in the portfolio. */
  instrument: gated(instrumentInput.optional(), portfolio),
};
export const receiptPart = z.strictObject({
  ...partBase,
  /** What comes off the debt. Exactly one of `amount` and `tendered`. */
  amount: cashAmount.optional(),
  /** Cash only: a fixed sum with the stamp duty inside. The server finds the amount credited. */
  tendered: cashAmount.optional(),
});
const paymentPart = z.strictObject({ ...partBase, amount: cashAmount });

const allocationInput = z
  .array(z.strictObject({ entryId: uuid, amount: cashAmount }))
  .min(1)
  .max(200);
/**
 * `OLDEST_FIRST` settles by due date. `NONE` keeps the money as an advance. What a list does
 * not use stays as an advance too.
 */
const allocationChoice = z.union([z.enum(['OLDEST_FIRST', 'NONE']), allocationInput]);

const allocation = z.object({
  entryId: uuid,
  documentId: uuid.nullable(),
  reference: z.string().nullable(),
  amount: decimalString,
  date: fiscalDate,
});

export const paymentKind = z.enum([
  'CUSTOMER_RECEIPT',
  'CUSTOMER_REFUND',
  'SUPPLIER_PAYMENT',
  'SUPPLIER_REFUND',
  'EXPENSE',
]);
const paymentShape = {
  id: uuid,
  number: z.string(),
  kind: paymentKind,
  direction: treasuryDirection,
  partner: partnerSummary.nullable(),
  /** Shared by the parts of a split payment. */
  groupId: uuid.nullable(),
  accountId: uuid,
  accountName: z.string(),
  mode: paymentMethod,
  date: fiscalDate,
  /** Without stamp duty. */
  amount: decimalString,
  stampDuty: decimalString,
  /** Duty given back to the client on a cash refund. */
  stampCredit: decimalString,
  /** What really moves: amount and stamp duty. */
  total: decimalString,
  reference: z.string().nullable(),
  /** Not matched to an invoice yet. */
  unallocated: decimalString,
  reversed: z.boolean(),
};
export const paymentRow = z.object(paymentShape);
export const payment = z.object({
  ...paymentShape,
  stamp: z
    .object({
      base: decimalString,
      tranches: count,
      rate: decimalString,
      dutyBeforeCap: decimalString,
    })
    .nullable(),
  allocations: z.array(allocation),
  instrumentId: gated(uuid.nullable(), portfolio),
  expenseId: uuid.nullable(),
  refundOfId: uuid.nullable(),
  cashLimitReason: z.string().nullable(),
  notes: z.string().nullable(),
  createdBy: personName,
  validatedAt: instant,
  sequenceNo: z.string(),
  recordHash: z.string(),
});
export type Payment = z.infer<typeof payment>;

const quotedPart = z.object({
  mode: paymentMethod,
  amount: decimalString,
  stampDuty: decimalString,
  total: decimalString,
  /** Cash handed back when a fixed sum cannot be used in full. */
  change: decimalString,
});
/** Shown before saving. None of them blocks, but `CASH_OVER_LIMIT` asks for a reason. */
const paymentWarning = z.discriminatedUnion('code', [
  /** Splitting a payment into several cash receipts on one day can lower the duty. */
  z.object({ code: z.literal('SEVERAL_CASH_RECEIPTS_TODAY'), count, amount: decimalString }),
  /** Its TVA stops being deductible (art. 30 CTCA). */
  z.object({
    code: z.literal('CASH_OVER_LIMIT'),
    documentId: uuid,
    reference: z.string().nullable(),
    documentTotal: decimalString,
    limit: decimalString,
  }),
  z.object({ code: z.literal('BOUNCED_CHECK_CLIENT') }),
]);

const receiptInput = {
  partnerId: uuid,
  parts: z.array(receiptPart).min(1).max(10),
  allocate: allocationChoice.default('OLDEST_FIRST'),
};
const supplierInput = {
  partnerId: uuid,
  parts: z.array(paymentPart).min(1).max(10),
  allocate: allocationChoice.default('OLDEST_FIRST'),
};
const paymentQuote = z.object({
  parts: z.array(quotedPart),
  amount: decimalString,
  stampDuty: decimalString,
  total: decimalString,
  allocations: z.array(z.object({ entryId: uuid, amount: decimalString })),
  unallocated: decimalString,
  warnings: z.array(paymentWarning),
});
const paymentGroup = z.object({
  groupId: uuid,
  payments: z.array(payment),
  quote: paymentQuote,
});
const notes = z.string().trim().max(1000).optional();
/** The total the user saw. A different one on the server is refused, never saved silently. */
const expectedTotal = positiveDecimalString.optional();

const readPayments = { audience: 'tenant', permission: 'treasury.payment.read' } as const;
const receive = { audience: 'tenant', permission: 'treasury.receipt.create' } as const;
const paySupplier = { audience: 'tenant', permission: 'treasury.supplier_payment.create' } as const;

export const payments = {
  list: endpoint({
    id: 'payments.list',
    method: 'GET',
    path: '/api/v1/payments',
    access: readPayments,
    query: pageQuery.extend({
      ...period,
      kind: paymentKind.optional(),
      mode: paymentMethod.optional(),
      partnerId: uuid.optional(),
      accountId: uuid.optional(),
    }),
    response: pageOf(paymentRow),
  }),
  get: endpoint({
    id: 'payments.get',
    method: 'GET',
    path: '/api/v1/payments/:id',
    access: readPayments,
    params: idParams,
    response: payment,
  }),
  /** Oldest due first. */
  openItems: endpoint({
    id: 'payments.openItems',
    method: 'GET',
    path: '/api/v1/payment-open-items',
    access: readPayments,
    query: z.strictObject({ partnerId: uuid, side: ledgerSide }),
    response: z.object({
      items: z.array(payableItem),
      totalLeft: decimalString,
      /** Advances and avoirs not matched yet. */
      unallocatedCredit: decimalString,
    }),
  }),
  quoteReceipt: endpoint({
    id: 'payments.quoteReceipt',
    method: 'POST',
    path: '/api/v1/payments/receipt-quotes',
    access: receive,
    body: z.strictObject(receiptInput),
    response: paymentQuote,
  }),
  receive: endpoint({
    id: 'payments.receive',
    method: 'POST',
    path: '/api/v1/payments/receipts',
    access: receive,
    body: z.strictObject({ ...receiptInput, expectedTotal, notes }),
    response: paymentGroup,
    status: 201,
    idempotent: true,
  }),
  quoteSupplierPayment: endpoint({
    id: 'payments.quoteSupplierPayment',
    method: 'POST',
    path: '/api/v1/payments/supplier-payment-quotes',
    access: paySupplier,
    body: z.strictObject(supplierInput),
    response: paymentQuote,
  }),
  paySupplier: endpoint({
    id: 'payments.paySupplier',
    method: 'POST',
    path: '/api/v1/payments/supplier-payments',
    access: paySupplier,
    body: z.strictObject({
      ...supplierInput,
      /** Required after a `CASH_OVER_LIMIT` warning. */
      cashLimitReason: reason.optional(),
      notes,
    }),
    response: paymentGroup,
    status: 201,
    idempotent: true,
  }),
  /** Gives a client money back, or records money a supplier gives back. */
  refund: endpoint({
    id: 'payments.refund',
    method: 'POST',
    path: '/api/v1/payments/refunds',
    access: { audience: 'tenant', permission: 'treasury.refund.create' },
    body: z.strictObject({
      side: ledgerSide,
      partnerId: uuid,
      accountId: uuid,
      mode: paymentMethod,
      amount: cashAmount,
      reference: reference.optional(),
      /** The receipt whose stamp duty is given back in proportion, in cash. */
      refundOfId: uuid.optional(),
      reason,
    }),
    response: payment,
    status: 201,
    idempotent: true,
  }),
  /** Matches an advance to invoices later. */
  allocate: endpoint({
    id: 'payments.allocate',
    method: 'POST',
    path: '/api/v1/payments/:id/allocations',
    access: { audience: 'tenant', permission: 'treasury.payment.allocate' },
    params: idParams,
    body: z.strictObject({
      allocate: z.union([z.literal('OLDEST_FIRST'), allocationInput]),
      /** Required when a cash advance would pay a supplier invoice above the legal limit. */
      cashLimitReason: reason.optional(),
    }),
    response: payment,
    idempotent: true,
  }),
  /**
   * For a payment entered by mistake. It writes the opposite movement and brings the debt back.
   * A check in the portfolio is cancelled there instead.
   */
  reverse: endpoint({
    id: 'payments.reverse',
    method: 'POST',
    path: '/api/v1/payments/:id/reverse',
    access: { audience: 'tenant', permission: 'treasury.payment.reverse' },
    params: idParams,
    body: z.strictObject({ reason }),
    response: payment,
    idempotent: true,
  }),
};

// Checks and drafts -------------------------------------------------------------------

export const instrumentStatus = z.enum([
  'RECU',
  'REMIS_EN_BANQUE',
  'ENCAISSE',
  'IMPAYE',
  'RESTITUE',
  'ENDOSSE',
  'ANNULE',
]);
export type InstrumentStatus = z.infer<typeof instrumentStatus>;
export const instrumentDirection = z.enum(['RECEIVED', 'ISSUED']);

const checkShape = {
  id: uuid,
  kind: instrumentKind,
  /** `ISSUED`: ours, given to a supplier. There `RECU` means given and not debited yet. */
  direction: instrumentDirection,
  status: instrumentStatus,
  number: z.string(),
  bankName: z.string(),
  drawerName: z.string().nullable(),
  partner: partnerSummary,
  amount: decimalString,
  issuedOn: fiscalDate,
  dueDate: fiscalDate,
  depositAccountId: uuid.nullable(),
  depositSlipNo: z.string().nullable(),
  endorsedTo: partnerSummary.nullable(),
  bouncedCount: count,
  paymentId: uuid.nullable(),
  /** Invoices it settles, or settled before it bounced. Empty for an advance. */
  settles: z.array(z.object({ documentId: uuid.nullable(), reference: z.string().nullable() })),
  /** What may happen next, from its status. */
  nextStatuses: z.array(instrumentStatus),
  version,
};
export const check = z.object(checkShape);
export type Check = z.infer<typeof check>;
export const checkDetail = z.object({
  ...checkShape,
  drawerRib: z.string().nullable(),
  scanFileId: uuid.nullable(),
  events: z.array(
    z.object({
      id: uuid,
      from: instrumentStatus.nullable(),
      to: instrumentStatus,
      date: fiscalDate,
      at: instant,
      reason: z.string().nullable(),
      bankFee: decimalString.nullable(),
      by: personName,
    }),
  ),
});

const readChecks = {
  audience: 'tenant',
  permission: 'treasury.check.read',
  gate: portfolio,
} as const;
const manageChecks = {
  audience: 'tenant',
  permission: 'treasury.check.manage',
  gate: portfolio,
} as const;
const stepBody = { version, date: fiscalDate.optional() };

export const checks = {
  /** One line per status. `ENCAISSE` counts only the period, by default the current month. */
  summary: endpoint({
    id: 'checks.summary',
    method: 'GET',
    path: '/api/v1/checks/summary',
    access: readChecks,
    query: z.strictObject({ ...period, direction: instrumentDirection.default('RECEIVED') }),
    response: z.object({
      from: fiscalDate,
      to: fiscalDate,
      items: z.array(z.object({ status: instrumentStatus, count, amount: decimalString })),
    }),
  }),
  /** By due date, the earliest first. */
  list: endpoint({
    id: 'checks.list',
    method: 'GET',
    path: '/api/v1/checks',
    access: readChecks,
    query: pageQuery.extend({
      status: instrumentStatus.optional(),
      direction: instrumentDirection.default('RECEIVED'),
      partnerId: uuid.optional(),
      dueFrom: fiscalDate.optional(),
      dueTo: fiscalDate.optional(),
    }),
    response: pageOf(check),
  }),
  get: endpoint({
    id: 'checks.get',
    method: 'GET',
    path: '/api/v1/checks/:id',
    access: readChecks,
    params: idParams,
    response: checkDetail,
  }),
  /** All or none. Takes checks received, and bounced ones presented again. */
  deposit: endpoint({
    id: 'checks.deposit',
    method: 'POST',
    path: '/api/v1/checks/deposits',
    access: manageChecks,
    body: z.strictObject({
      accountId: uuid,
      date: fiscalDate.optional(),
      slipNo: z.string().trim().min(1).max(60),
      checks: z
        .array(z.strictObject({ id: uuid, version }))
        .min(1)
        .max(200),
    }),
    response: z.object({ count, amount: decimalString, items: z.array(check) }),
    idempotent: true,
  }),
  /** The bank has paid. For an issued check, the bank has debited it. */
  clear: endpoint({
    id: 'checks.clear',
    method: 'POST',
    path: '/api/v1/checks/:id/clear',
    access: manageChecks,
    params: idParams,
    body: z.strictObject(stepBody),
    response: checkDetail,
    idempotent: true,
  }),
  /** Reverses the settlement, brings the debt back with its first due date, flags the client. */
  bounce: endpoint({
    id: 'checks.bounce',
    method: 'POST',
    path: '/api/v1/checks/:id/bounce',
    access: manageChecks,
    params: idParams,
    body: z.strictObject({ ...stepBody, reason, bankFee: cashAmount.optional() }),
    response: checkDetail,
    idempotent: true,
  }),
  /** Passes a client's check to a supplier and settles what we owe. */
  endorse: endpoint({
    id: 'checks.endorse',
    method: 'POST',
    path: '/api/v1/checks/:id/endorse',
    access: manageChecks,
    params: idParams,
    body: z.strictObject({
      version,
      supplierId: uuid,
      allocate: allocationChoice.default('OLDEST_FIRST'),
    }),
    response: checkDetail,
    idempotent: true,
  }),
  /** Hands the check back to the client. The debt comes back if it had not already. */
  giveBack: endpoint({
    id: 'checks.giveBack',
    method: 'POST',
    path: '/api/v1/checks/:id/give-back',
    access: manageChecks,
    params: idParams,
    body: z.strictObject({ ...stepBody, reason }),
    response: checkDetail,
    idempotent: true,
  }),
  /** Entered by mistake. */
  cancel: endpoint({
    id: 'checks.cancel',
    method: 'POST',
    path: '/api/v1/checks/:id/cancel',
    access: manageChecks,
    params: idParams,
    body: z.strictObject({ version, reason }),
    response: checkDetail,
    idempotent: true,
  }),
};

// Expenses ----------------------------------------------------------------------------

export const expenseCategory = z.object({
  id: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  parentId: uuid.nullable(),
  glAccountCode: z.string().nullable(),
  archived: z.boolean(),
});
const categoryNames = {
  nameFr: z.string().trim().min(2).max(160),
  nameAr: z.string().trim().min(2).max(160).nullable().optional(),
  /** SCF class 6, or 421 to pay wages that payroll has already counted as an expense. */
  glAccountCode: z
    .string()
    .regex(/^(6\d{1,9}|421)$/)
    .nullable()
    .optional(),
};
export const expense = z.object({
  id: uuid,
  date: fiscalDate,
  category: z.object({ id: uuid, code: z.string(), nameFr: z.string(), nameAr: personName }),
  partner: partnerSummary.nullable(),
  label: z.string(),
  amountHt: decimalString,
  tvaCode: z.string().nullable(),
  tvaAmount: decimalString,
  tvaDeductible: z.boolean(),
  amountTtc: decimalString,
  receiptFileId: uuid.nullable(),
  payment: z.object({
    id: uuid,
    number: z.string(),
    accountId: uuid,
    accountName: z.string(),
    mode: paymentMethod,
    reference: z.string().nullable(),
    reversed: z.boolean(),
  }),
  createdBy: personName,
});

const readExpenses = { audience: 'tenant', permission: 'treasury.expense.read' } as const;
const manageCategories = {
  audience: 'tenant',
  permission: 'treasury.expense_category.manage',
} as const;

export const expenseCategories = {
  list: endpoint({
    id: 'expenseCategories.list',
    method: 'GET',
    path: '/api/v1/expense-categories',
    access: readExpenses,
    query: z.strictObject({ archived: flagQuery.optional() }),
    response: z.object({ items: z.array(expenseCategory) }),
  }),
  create: endpoint({
    id: 'expenseCategories.create',
    method: 'POST',
    path: '/api/v1/expense-categories',
    access: manageCategories,
    body: z.strictObject({
      ...categoryNames,
      code: z
        .string()
        .trim()
        .regex(/^[A-Z0-9][A-Z0-9_-]{0,29}$/),
      parentId: uuid.nullable().optional(),
    }),
    response: expenseCategory,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'expenseCategories.update',
    method: 'PATCH',
    path: '/api/v1/expense-categories/:id',
    access: manageCategories,
    params: idParams,
    body: z.strictObject({
      ...categoryNames,
      nameFr: categoryNames.nameFr.optional(),
      archived: z.boolean().optional(),
    }),
    response: expenseCategory,
  }),
};

export const expenses = {
  list: endpoint({
    id: 'expenses.list',
    method: 'GET',
    path: '/api/v1/expenses',
    access: readExpenses,
    query: pageQuery.extend({
      ...period,
      categoryId: uuid.optional(),
      accountId: uuid.optional(),
    }),
    response: pageOf(expense),
  }),
  get: endpoint({
    id: 'expenses.get',
    method: 'GET',
    path: '/api/v1/expenses/:id',
    access: readExpenses,
    params: idParams,
    response: expense,
  }),
  /** The photo or scan added with the expense. */
  receipt: endpoint({
    id: 'expenses.receipt',
    method: 'GET',
    path: '/api/v1/expenses/:id/receipt',
    access: readExpenses,
    params: idParams,
    response: fileAnswer,
    download: true,
  }),
  /** Recorded and paid at once. Reverse its payment to undo it. */
  create: endpoint({
    id: 'expenses.create',
    method: 'POST',
    path: '/api/v1/expenses',
    access: { audience: 'tenant', permission: 'treasury.expense.create' },
    body: z.strictObject({
      categoryId: uuid,
      partnerId: uuid.optional(),
      label,
      amountHt: cashAmount,
      /** With a TVA code, the amount printed on the receipt. */
      tva: z
        .strictObject({
          code: z.string().max(20),
          amount: positiveDecimalString,
          /** Needs the supplier and the number of the invoice. */
          deductible: z.boolean(),
          invoiceNumber: z.string().trim().min(1).max(80).optional(),
          invoiceDate: fiscalDate.optional(),
        })
        .optional(),
      accountId: uuid,
      mode: paymentMethod,
      reference: reference.optional(),
      receiptFileId: uuid.optional(),
    }),
    response: expense,
    status: 201,
    idempotent: true,
  }),
};

// Supplier payment schedule -----------------------------------------------------------

export const scheduleStatus = z.enum(['PLANNED', 'PAID', 'CANCELLED']);
export const paymentSchedule = z.object({
  id: uuid,
  partner: partnerSummary,
  purchaseDocumentId: uuid.nullable(),
  documentReference: z.string().nullable(),
  dueDate: fiscalDate,
  overdueDays: count,
  amount: decimalString,
  mode: paymentMethod.nullable(),
  accountId: uuid.nullable(),
  status: scheduleStatus,
  paymentId: uuid.nullable(),
  note: z.string().nullable(),
  version,
});
const instalment = {
  dueDate: fiscalDate,
  amount: cashAmount,
  mode: paymentMethod.nullable().optional(),
  accountId: uuid.nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
};
const manageSchedules = { audience: 'tenant', permission: 'treasury.schedule.manage' } as const;

export const paymentSchedules = {
  /** By due date, the earliest first. */
  list: endpoint({
    id: 'paymentSchedules.list',
    method: 'GET',
    path: '/api/v1/payment-schedules',
    access: readPayments,
    query: pageQuery.extend({
      ...period,
      status: scheduleStatus.default('PLANNED'),
      partnerId: uuid.optional(),
    }),
    response: pageOf(paymentSchedule).extend({
      /** Of everything that matches, not of the page. */
      total: decimalString,
      overdue: decimalString,
    }),
  }),
  /** Splits one supplier invoice, or plans a payment without an invoice. */
  create: endpoint({
    id: 'paymentSchedules.create',
    method: 'POST',
    path: '/api/v1/payment-schedules',
    access: manageSchedules,
    body: z.strictObject({
      partnerId: uuid,
      purchaseDocumentId: uuid.optional(),
      instalments: z.array(z.strictObject(instalment)).min(1).max(60),
    }),
    response: z.object({ items: z.array(paymentSchedule) }),
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'paymentSchedules.update',
    method: 'PATCH',
    path: '/api/v1/payment-schedules/:id',
    access: manageSchedules,
    params: idParams,
    body: z
      .strictObject({ ...instalment, version })
      .partial()
      .required({ version: true }),
    response: paymentSchedule,
  }),
  cancel: endpoint({
    id: 'paymentSchedules.cancel',
    method: 'POST',
    path: '/api/v1/payment-schedules/:id/cancel',
    access: manageSchedules,
    params: idParams,
    body: z.strictObject({ version }),
    response: paymentSchedule,
  }),
  /** Pays the planned amount and settles the invoice. */
  pay: endpoint({
    id: 'paymentSchedules.pay',
    method: 'POST',
    path: '/api/v1/payment-schedules/:id/pay',
    access: paySupplier,
    params: idParams,
    body: z.strictObject({
      version,
      ...partBase,
      cashLimitReason: reason.optional(),
    }),
    response: z.object({ schedule: paymentSchedule, payment }),
    idempotent: true,
  }),
};

// Daily closing -----------------------------------------------------------------------

/** Notes and coins in use, in dinars, largest first. */
export const DENOMINATIONS = [
  '2000',
  '1000',
  '500',
  '200',
  '100',
  '50',
  '20',
  '10',
  '5',
  '2',
  '1',
] as const;
export const denomination = z.enum(DENOMINATIONS);
const counts = z.partialRecord(denomination, z.int().min(0).max(100_000));

const closingFigures = {
  accountId: uuid,
  accountName: z.string(),
  zNumber: z.string(),
  businessDate: fiscalDate,
  /** Earlier than `businessDate` when idle days were skipped. */
  coversFrom: fiscalDate,
  opening: decimalString,
  /**
   * Cash movements by kind. `stampDuty` is part of `in` for client receipts: show
   * `in − stampDuty` as the receipts.
   */
  cash: z.array(
    z.object({
      kind: treasuryTransactionKind,
      count,
      in: decimalString,
      out: decimalString,
    }),
  ),
  stampDuty: z.object({ count, amount: decimalString }),
  totalIn: decimalString,
  totalOut: decimalString,
  expected: decimalString,
  /** Client receipts by other methods since the last closing, in the whole company. */
  otherMethods: z.array(z.object({ mode: paymentMethod, count, amount: decimalString })),
  /** Company sales since the last closing of this cashbox. */
  sales: z.object({
    invoices: count,
    avoirs: count,
    /** Net of avoirs. */
    ht: decimalString,
    tva: z.array(
      z.object({ code: z.string(), rate: rateString, base: decimalString, amount: decimalString }),
    ),
    /** Net of avoirs. */
    ttc: decimalString,
    invoicedTtc: decimalString,
    avoirTtc: decimalString,
  }),
  series: z.array(z.object({ code: z.string(), first: z.string(), last: z.string() })),
  /** Net sales TTC since this cashbox was created. Never reset. */
  runningTotal: decimalString,
  firstSequenceNo: z.string().nullable(),
  lastSequenceNo: z.string().nullable(),
};
export const closingPreview = z.object({
  ...closingFigures,
  denominations: z.array(denomination),
  /**
   * What the centimes of the day can leave missing or extra, since nobody can pay them in cash.
   * A difference within these needs no reason and no approval.
   */
  rounding: z.object({ missing: decimalString, extra: decimalString }),
  /** False when this day is already closed or has not begun. */
  canClose: z.boolean(),
});
export const dailyClosing = z.object({
  ...closingFigures,
  id: uuid,
  counted: decimalString,
  difference: decimalString,
  differenceReason: z.string().nullable(),
  /** The difference is only centimes that could not be paid in cash. */
  isRounding: z.boolean(),
  /** Null when only the total was counted. */
  counts: counts.nullable(),
  closedBy: personName,
  closedAt: instant,
  sequenceNo: z.string(),
  prevHash: z.string(),
  recordHash: z.string(),
});
export type DailyClosing = z.infer<typeof dailyClosing>;

const readClosings = { audience: 'tenant', permission: 'treasury.closing.read' } as const;
const close = {
  audience: 'tenant',
  permission: 'treasury.closing.create',
  /** A suspended customer can still close the day. */
  allowedUntil: 'READ_ONLY',
} as const;

export const dailyClosings = {
  list: endpoint({
    id: 'dailyClosings.list',
    method: 'GET',
    path: '/api/v1/daily-closings',
    access: readClosings,
    query: pageQuery.extend({ ...period, accountId: uuid.optional() }),
    response: pageOf(
      z.object({
        id: uuid,
        accountId: uuid,
        accountName: z.string(),
        zNumber: z.string(),
        businessDate: fiscalDate,
        expected: decimalString,
        counted: decimalString,
        difference: decimalString,
        isRounding: z.boolean(),
        closedBy: personName,
        closedAt: instant,
      }),
    ),
  }),
  get: endpoint({
    id: 'dailyClosings.get',
    method: 'GET',
    path: '/api/v1/daily-closings/:id',
    access: readClosings,
    params: idParams,
    response: dailyClosing,
  }),
  /** The oldest day still open. Days close in order. */
  preview: endpoint({
    id: 'dailyClosings.preview',
    method: 'GET',
    path: '/api/v1/daily-closings/preview',
    access: close,
    query: z.strictObject({ accountId: uuid }),
    response: closingPreview,
  }),
  /**
   * Final. A difference larger than `rounding` needs a reason, and `treasury.closing.difference`
   * or a supervisor's PIN.
   * For the PIN: subject `treasury_account`, the cashbox id, facts `businessDate`, `expected`,
   * `counted`.
   */
  close: endpoint({
    id: 'dailyClosings.close',
    method: 'POST',
    path: '/api/v1/daily-closings',
    access: close,
    body: z.strictObject({
      accountId: uuid,
      businessDate: fiscalDate,
      /** From the preview. A movement recorded since then is refused, and the count starts over. */
      expected: decimalString,
      counts,
      differenceReason: reason.optional(),
    }),
    response: dailyClosing,
    status: 201,
    idempotent: true,
  }),
};
