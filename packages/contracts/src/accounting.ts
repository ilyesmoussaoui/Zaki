import { z } from 'zod';
import { endpoint } from './endpoint.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  noContent,
  pageOf,
  pageQuery,
  positiveDecimalString,
  reason,
  uuid,
  version,
} from './primitives.js';

/**
 * SCF accounting. Entries are never deleted once posted, a locked period never reopens, and
 * every report is computed from the posted lines.
 */
const count = z.int().nonnegative();
const accountCode = z.string().regex(/^[1-7]\d{0,19}$/, 'accountCode');
const label = z.string().trim().min(2).max(240);
const name = z.string().trim().min(2).max(240);
/** Entries are kept in centimes. `12.5000` is, `12.5010` is not. */
const centimes = positiveDecimalString.regex(/^\d+(\.\d{1,2}0{0,2})?$/, 'decimal');
const reference = z.string().trim().min(1).max(120);

const read = { audience: 'tenant', permission: 'accounting.entry.read' } as const;
const write = { audience: 'tenant', permission: 'accounting.entry.write' } as const;
const post = { audience: 'tenant', permission: 'accounting.entry.post' } as const;
const setup = { audience: 'tenant', permission: 'accounting.setup.manage' } as const;
const periods = { audience: 'tenant', permission: 'accounting.period.manage' } as const;
const gate = { module: 'scf_accounting' } as const;
const portalGate = { module: 'scf_accounting', flag: 'enable_accountant_portal' } as const;

export const accountRef = z.object({
  id: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
});
export type AccountRef = z.infer<typeof accountRef>;
const partnerRef = z.object({ id: uuid, code: z.string(), name: z.string() });
export const journalKind = z.enum([
  'SALES',
  'PURCHASES',
  'CASH',
  'BANK',
  'PAYROLL',
  'OD',
  'OPENING',
  'CLOSING',
]);
export const journal = z.object({
  id: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  kind: journalKind,
});
export type Journal = z.infer<typeof journal>;
export const postingSource = z.enum([
  'SALES_DOCUMENT',
  'PURCHASE_DOCUMENT',
  'TREASURY_TRANSACTION',
  'PAYROLL_RUN',
  'STOCK_OPERATION',
  'TAX_FILING',
  'OPENING',
  'MANUAL',
]);
export type PostingSource = z.infer<typeof postingSource>;
export const periodStatus = z.enum(['OPEN', 'CLOSED', 'LOCKED']);
export type PeriodStatus = z.infer<typeof periodStatus>;

// Opening the books -------------------------------------------------------------------

export const accountingSetup = {
  get: endpoint({
    id: 'accountingSetup.get',
    method: 'GET',
    path: '/api/v1/accounting-setup',
    access: { ...read, gate },
    response: z.object({
      /** False until someone opens the first year. */
      ready: z.boolean(),
      /** Start of the year that contains today, from the company's settings. */
      suggestedYearStart: fiscalDate,
      /** Off: operations wait in the queue until the accountant posts them. */
      autoPosting: z.boolean(),
      journals: z.array(journal),
    }),
  }),
  /** Copies the SCF chart, the journals and the posting rules, and opens the first year. */
  open: endpoint({
    id: 'accountingSetup.open',
    method: 'POST',
    path: '/api/v1/accounting-setup',
    access: { ...setup, gate },
    body: z.strictObject({ yearStartsOn: fiscalDate }),
    response: z.object({ yearId: uuid, accounts: count }),
    status: 201,
    idempotent: true,
  }),
};

// Chart of accounts and posting rules -------------------------------------------------

export const glAccountType = z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']);
export const glAccount = accountRef.extend({
  type: glAccountType,
  isPostable: z.boolean(),
  isReconcilable: z.boolean(),
  /** 40 and 41: every line names a client or a supplier. */
  needsPartner: z.boolean(),
  /** Follows a cashbox or a bank account. */
  treasuryAccountId: uuid.nullable(),
  archived: z.boolean(),
  /** Carries at least one line. */
  used: z.boolean(),
  version,
});
export type GlAccount = z.infer<typeof glAccount>;

export const glAccounts = {
  /** The whole chart, by code: a few hundred rows. */
  list: endpoint({
    id: 'glAccounts.list',
    method: 'GET',
    path: '/api/v1/gl-accounts',
    access: { ...read, gate },
    response: z.object({ items: z.array(glAccount) }),
  }),
  create: endpoint({
    id: 'glAccounts.create',
    method: 'POST',
    path: '/api/v1/gl-accounts',
    access: { ...setup, gate },
    body: z.strictObject({
      code: accountCode,
      nameFr: name,
      nameAr: name.nullable().optional(),
      isReconcilable: z.boolean().default(false),
    }),
    response: glAccount,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'glAccounts.update',
    method: 'PATCH',
    path: '/api/v1/gl-accounts/:id',
    access: { ...setup, gate },
    params: idParams,
    body: z.strictObject({
      version,
      nameFr: name.optional(),
      nameAr: name.nullable().optional(),
      isReconcilable: z.boolean().optional(),
      archived: z.boolean().optional(),
    }),
    response: glAccount,
  }),
};

export const postingRule = z.object({
  id: uuid,
  source: postingSource,
  /** `GOODS`, `TVA`. The screens translate it. */
  eventKey: z.string(),
  journalCode: z.string(),
  debit: accountRef,
  credit: accountRef,
  /** The side replaced by the account of the cashbox, of the bank or of the expense. */
  variableSide: z.enum(['DEBIT', 'CREDIT']).nullable(),
  version,
});
export type PostingRule = z.infer<typeof postingRule>;
export const postingRules = {
  list: endpoint({
    id: 'postingRules.list',
    method: 'GET',
    path: '/api/v1/posting-rules',
    access: { ...read, gate },
    response: z.object({ items: z.array(postingRule) }),
  }),
  /** Applies to what is posted from now on. */
  update: endpoint({
    id: 'postingRules.update',
    method: 'PATCH',
    path: '/api/v1/posting-rules/:id',
    access: { ...setup, gate },
    params: idParams,
    body: z.strictObject({
      version,
      debitAccountId: uuid.optional(),
      creditAccountId: uuid.optional(),
    }),
    response: postingRule,
  }),
};

// Entries -----------------------------------------------------------------------------

export const journalEntryStatus = z.enum(['DRAFT', 'POSTED']);
export const journalEntrySummary = z.object({
  id: uuid,
  journalCode: z.string(),
  status: journalEntryStatus,
  /** `VTE-2027-01-000012`. Null on a draft. */
  number: z.string().nullable(),
  date: fiscalDate,
  /** Set when the month of the document was already closed. */
  documentDate: fiscalDate.nullable(),
  reference: z.string().nullable(),
  label: z.string(),
  source: postingSource,
  total: decimalString,
});
export type JournalEntrySummary = z.infer<typeof journalEntrySummary>;
export const journalEntryLine = z.object({
  id: uuid,
  lineNo: z.int(),
  account: accountRef,
  partner: partnerRef.nullable(),
  label: z.string().nullable(),
  debit: decimalString,
  credit: decimalString,
  dueDate: fiscalDate.nullable(),
  /** Lettrage code. */
  letter: z.string().nullable(),
});
export const journalEntry = journalEntrySummary.extend({
  journalId: uuid,
  sourceId: uuid.nullable(),
  lines: z.array(journalEntryLine),
  reverses: z.object({ id: uuid, number: z.string().nullable() }).nullable(),
  reversedBy: z.object({ id: uuid, number: z.string().nullable() }).nullable(),
  periodStatus,
  createdBy: z.string().nullable(),
  postedAt: instant.nullable(),
  version,
});
export type JournalEntry = z.infer<typeof journalEntry>;

/** An amount above zero on exactly one side. */
const lineInput = z
  .strictObject({
    accountId: uuid,
    partnerId: uuid.nullable().optional(),
    label: label.nullable().optional(),
    debit: centimes.optional(),
    credit: centimes.optional(),
    dueDate: fiscalDate.nullable().optional(),
  })
  .refine((l) => [l.debit, l.credit].filter((v) => v && /[1-9]/.test(v)).length === 1, 'oneSide');
const entryInput = {
  journalId: uuid,
  date: fiscalDate,
  reference: reference.nullable().optional(),
  label,
  lines: z.array(lineInput).min(2).max(500),
};

export const journalEntries = {
  /** Latest first. */
  list: endpoint({
    id: 'journalEntries.list',
    method: 'GET',
    path: '/api/v1/journal-entries',
    access: { ...read, gate },
    query: pageQuery.extend({
      journalId: uuid.optional(),
      status: journalEntryStatus.optional(),
      source: postingSource.optional(),
      sourceId: uuid.optional(),
      from: fiscalDate.optional(),
      to: fiscalDate.optional(),
    }),
    response: pageOf(journalEntrySummary),
  }),
  get: endpoint({
    id: 'journalEntries.get',
    method: 'GET',
    path: '/api/v1/journal-entries/:id',
    access: { ...read, gate },
    params: idParams,
    response: journalEntry,
  }),
  /** Saved as a draft, which may be unbalanced. */
  create: endpoint({
    id: 'journalEntries.create',
    method: 'POST',
    path: '/api/v1/journal-entries',
    access: { ...write, gate },
    body: z.strictObject(entryInput),
    response: journalEntry,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'journalEntries.update',
    method: 'PUT',
    path: '/api/v1/journal-entries/:id',
    access: { ...write, gate },
    params: idParams,
    body: z.strictObject({ version, ...entryInput }),
    response: journalEntry,
  }),
  /** Drafts only. */
  remove: endpoint({
    id: 'journalEntries.remove',
    method: 'DELETE',
    path: '/api/v1/journal-entries/:id',
    access: { ...write, gate },
    params: idParams,
    response: noContent,
    status: 204,
  }),
  /** Takes a number. The entry never changes again. */
  post: endpoint({
    id: 'journalEntries.post',
    method: 'POST',
    path: '/api/v1/journal-entries/:id/post',
    access: { ...post, gate },
    params: idParams,
    body: z.strictObject({ version }),
    response: journalEntry,
    idempotent: true,
  }),
  /** Posts the opposite entry at `date`. */
  reverse: endpoint({
    id: 'journalEntries.reverse',
    method: 'POST',
    path: '/api/v1/journal-entries/:id/reverse',
    access: { ...post, gate },
    params: idParams,
    body: z.strictObject({ date: fiscalDate, reason }),
    response: journalEntry,
    status: 201,
    idempotent: true,
  }),
  /** Clients and suppliers, for a line on accounts 40 and 41. */
  partners: endpoint({
    id: 'journalEntries.partners',
    method: 'GET',
    path: '/api/v1/accounting-partners',
    access: { ...read, gate },
    query: z.strictObject({ q: z.string().trim().max(120).default('') }),
    response: z.object({ items: z.array(partnerRef) }),
  }),
};

// Operations waiting to be posted -----------------------------------------------------

export const factStatus = z.enum(['PENDING', 'FAILED', 'POSTED', 'SKIPPED']);
export const accountingFact = z.object({
  id: uuid,
  source: postingSource,
  sourceId: uuid,
  date: fiscalDate,
  reference: z.string().nullable(),
  label: z.string(),
  status: factStatus,
  /** Why it could not be posted: an error code with its parameters. */
  problem: z
    .object({
      code: z.string(),
      params: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
    })
    .nullable(),
  reason: z.string().nullable(),
  entryId: uuid.nullable(),
});
export type AccountingFact = z.infer<typeof accountingFact>;
export const accountingFacts = {
  /** Oldest first. `waiting` is what still needs someone: pending and failed. */
  list: endpoint({
    id: 'accountingFacts.list',
    method: 'GET',
    path: '/api/v1/accounting-facts',
    access: { ...read, gate },
    query: pageQuery.extend({
      view: z.enum(['waiting', 'failed', 'skipped']).default('waiting'),
      source: postingSource.optional(),
    }),
    response: pageOf(accountingFact).extend({ pending: count, failed: count }),
  }),
  /** The lines it would post now, with today's rules. */
  preview: endpoint({
    id: 'accountingFacts.preview',
    method: 'GET',
    path: '/api/v1/accounting-facts/:id/preview',
    access: { ...read, gate },
    params: idParams,
    response: z.object({
      journalCode: z.string(),
      date: fiscalDate,
      lines: z.array(
        z.object({
          account: accountRef,
          partnerName: z.string().nullable(),
          debit: decimalString,
          credit: decimalString,
        }),
      ),
    }),
  }),
  /** The ones named, or the oldest. At most 200 a call: repeat while `remaining` falls. */
  post: endpoint({
    id: 'accountingFacts.post',
    method: 'POST',
    path: '/api/v1/accounting-facts/post',
    access: { ...post, gate },
    body: z.strictObject({ ids: z.array(uuid).min(1).max(200).optional() }),
    response: z.object({ posted: count, failed: count, remaining: count }),
  }),
  /** Sets aside for good, for example what the former software already recorded. */
  skip: endpoint({
    id: 'accountingFacts.skip',
    method: 'POST',
    path: '/api/v1/accounting-facts/:id/skip',
    access: { ...post, gate },
    params: idParams,
    body: z.strictObject({ reason }),
    response: accountingFact,
  }),
};

// Reports -----------------------------------------------------------------------------

const range = { from: fiscalDate, to: fiscalDate };
export const ledgerLine = z.object({
  id: uuid,
  entryId: uuid,
  date: fiscalDate,
  journalCode: z.string(),
  number: z.string(),
  reference: z.string().nullable(),
  label: z.string(),
  partner: partnerRef.nullable(),
  debit: decimalString,
  credit: decimalString,
  /** Debit minus credit since the start of the year, this line included. */
  balance: decimalString,
  letter: z.string().nullable(),
});
export type LedgerLine = z.infer<typeof ledgerLine>;

/** Grand Livre: one account, or every account under a heading. */
export const accountLedger = {
  get: endpoint({
    id: 'accountLedger.get',
    method: 'GET',
    path: '/api/v1/ledger',
    access: { ...read, gate },
    query: pageQuery.omit({ q: true }).extend({
      ...range,
      code: accountCode,
      partnerId: uuid.optional(),
    }),
    response: pageOf(ledgerLine).extend({
      account: accountRef,
      opening: decimalString,
      debit: decimalString,
      credit: decimalString,
      closing: decimalString,
    }),
  }),
};

const sixColumns = {
  openingDebit: decimalString,
  openingCredit: decimalString,
  debit: decimalString,
  credit: decimalString,
  closingDebit: decimalString,
  closingCredit: decimalString,
};
export const trialBalanceRow = z.object({
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  /** A total of the accounts below it. */
  isTotal: z.boolean(),
  ...sixColumns,
});
export type TrialBalanceRow = z.infer<typeof trialBalanceRow>;
export const trialBalance = {
  get: endpoint({
    id: 'trialBalance.get',
    method: 'GET',
    path: '/api/v1/trial-balance',
    access: { ...read, gate },
    query: z.strictObject({
      ...range,
      /** Digits shown: 2, 3, or every account with subtotals. */
      level: z.enum(['2', '3', 'all']).default('all'),
    }),
    response: z.object({
      rows: z.array(trialBalanceRow),
      totals: z.object(sixColumns),
      /** Movements of the journals over the same dates. Equal to the movement columns. */
      journals: z.object({ debit: decimalString, credit: decimalString }),
      balanced: z.boolean(),
      /** Some period is not locked yet, or operations are waiting. */
      provisional: z.boolean(),
    }),
  }),
  /** Balance auxiliaire. */
  partners: endpoint({
    id: 'trialBalance.partners',
    method: 'GET',
    path: '/api/v1/trial-balance/partners',
    access: { ...read, gate },
    query: z.strictObject({ ...range, code: accountCode }),
    response: z.object({
      rows: z.array(z.object({ partner: partnerRef.nullable(), ...sixColumns })),
      totals: z.object(sixColumns),
    }),
  }),
};

// Lettrage ----------------------------------------------------------------------------

export const letteringLine = ledgerLine
  .omit({ balance: true })
  .extend({ dueDate: fiscalDate.nullable(), groupId: uuid.nullable(), partial: z.boolean() });
export type LetteringLine = z.infer<typeof letteringLine>;
export const lettering = {
  /** Who has lines to match on this account. */
  partners: endpoint({
    id: 'lettering.partners',
    method: 'GET',
    path: '/api/v1/lettering/partners',
    access: { ...read, gate },
    query: z.strictObject({ accountId: uuid }),
    response: z.object({
      items: z.array(
        z.object({
          partner: partnerRef.nullable(),
          openLines: count,
          /** Debit minus credit of the lines not matched. */
          balance: decimalString,
          oldest: fiscalDate,
        }),
      ),
    }),
  }),
  lines: endpoint({
    id: 'lettering.lines',
    method: 'GET',
    path: '/api/v1/lettering',
    access: { ...read, gate },
    query: pageQuery.omit({ q: true }).extend({
      accountId: uuid,
      /** Leave it out for the lines without a third party. */
      partnerId: uuid.optional(),
      view: z.enum(['open', 'matched']).default('open'),
    }),
    response: pageOf(letteringLine),
  }),
  create: endpoint({
    id: 'lettering.create',
    method: 'POST',
    path: '/api/v1/lettering',
    access: { ...write, gate },
    body: z.strictObject({
      lineIds: z.array(uuid).min(2).max(500),
      /** Accepts lines that do not cancel out. */
      partial: z.boolean().default(false),
    }),
    response: z.object({ id: uuid, code: z.string(), balanced: z.boolean() }),
    status: 201,
    idempotent: true,
  }),
  /** Matches what leaves no doubt: same reference, same amount, or a balance back to zero. */
  auto: endpoint({
    id: 'lettering.auto',
    method: 'POST',
    path: '/api/v1/lettering/auto',
    access: { ...write, gate },
    body: z.strictObject({ accountId: uuid, partnerId: uuid.optional() }),
    response: z.object({ groups: count, lines: count }),
  }),
  remove: endpoint({
    id: 'lettering.remove',
    method: 'DELETE',
    path: '/api/v1/lettering/:id',
    access: { ...write, gate },
    params: idParams,
    response: noContent,
    status: 204,
  }),
};

// Years and periods -------------------------------------------------------------------

export const accountingPeriod = z.object({
  id: uuid,
  periodNo: z.int(),
  startsOn: fiscalDate,
  endsOn: fiscalDate,
  status: periodStatus,
  entries: count,
  drafts: count,
  /** Pending or failed operations dated in the period. */
  waiting: count,
  debit: decimalString,
  lockedAt: instant.nullable(),
  lockedBy: z.string().nullable(),
  recordHash: z.string().nullable(),
  version,
});
export type AccountingPeriod = z.infer<typeof accountingPeriod>;
export const accountingYear = z.object({
  id: uuid,
  label: z.string(),
  startsOn: fiscalDate,
  endsOn: fiscalDate,
  status: periodStatus,
  closedAt: instant.nullable(),
  version,
  periods: z.array(accountingPeriod),
});
export type AccountingYear = z.infer<typeof accountingYear>;
const step = z.strictObject({ version });
export const accountingPeriods = {
  years: endpoint({
    id: 'accountingPeriods.years',
    method: 'GET',
    path: '/api/v1/accounting-years',
    access: { ...read, gate },
    response: z.object({ items: z.array(accountingYear) }),
  }),
  /** No new entry. Can be undone. */
  close: endpoint({
    id: 'accountingPeriods.close',
    method: 'POST',
    path: '/api/v1/periods/:id/close',
    access: { ...periods, gate },
    params: idParams,
    body: step,
    response: accountingPeriod,
  }),
  reopen: endpoint({
    id: 'accountingPeriods.reopen',
    method: 'POST',
    path: '/api/v1/periods/:id/reopen',
    access: { ...periods, gate },
    params: idParams,
    body: step,
    response: accountingPeriod,
  }),
  /** Final. The journal totals enter the company's hash chain. */
  lock: endpoint({
    id: 'accountingPeriods.lock',
    method: 'POST',
    path: '/api/v1/periods/:id/lock',
    access: { ...periods, gate },
    params: idParams,
    body: step,
    response: accountingPeriod,
    idempotent: true,
  }),
  /** Final. Every period must be locked. Posts the opening entry of the next year. */
  closeYear: endpoint({
    id: 'accountingPeriods.closeYear',
    method: 'POST',
    path: '/api/v1/accounting-years/:id/close',
    access: { ...periods, gate },
    params: idParams,
    body: step,
    response: z.object({ openingEntryId: uuid.nullable(), result: decimalString }),
    idempotent: true,
  }),
};

const uninvoicedFigures = { ht: decimalString, tva: decimalString, ttc: decimalString };
export const uninvoicedProposal = z.object({
  asOf: fiscalDate,
  /** `CHANGED`: accepted once, and the deliveries or invoices of the month moved since. */
  state: z.enum(['NONE', 'PROPOSED', 'CHANGED', 'ACCEPTED']),
  clients: z.array(
    z.object({
      id: uuid,
      name: z.string(),
      ...uninvoicedFigures,
      deliveries: z.array(z.object({ id: uuid, number: z.string(), date: fiscalDate })),
    }),
  ),
  total: z.object(uninvoicedFigures),
  /** On 418, TVA included, after what was accepted already. Negative when too much was. */
  toPost: decimalString,
  entries: z.array(z.object({ id: uuid, number: z.string() })),
});
export type UninvoicedProposal = z.infer<typeof uninvoicedProposal>;
export const uninvoicedSales = {
  /** Goods delivered in or before the month and not invoiced at its end. Empty until it is over. */
  get: endpoint({
    id: 'uninvoicedSales.get',
    method: 'GET',
    path: '/api/v1/periods/:id/uninvoiced-sales',
    access: { ...read, gate },
    params: idParams,
    response: uninvoicedProposal,
  }),
  /** Posts the entry on the last day of the month and its reversal on the day after. */
  accept: endpoint({
    id: 'uninvoicedSales.accept',
    method: 'POST',
    path: '/api/v1/periods/:id/uninvoiced-sales',
    access: { ...post, gate },
    params: idParams,
    /** The amount the accountant saw. Refused when it is no longer the right one. */
    body: z.strictObject({ toPost: decimalString }),
    response: uninvoicedProposal,
    idempotent: true,
  }),
};

// Controls, statements and exports ----------------------------------------------------

export const controlKey = z.enum([
  'ENTRIES_BALANCED',
  'LEDGER_EQUALS_JOURNALS',
  'WAITING_FACTS',
  'DRAFTS',
  'CUSTOMERS',
  'SUPPLIERS',
  'STOCK',
  'TREASURY',
  'GOODS_IN_TRANSIT',
  'SUSPENSE',
  'TRANSFERS',
  /** Shown once a payroll is posted: wages also paid as an expense of class 631. */
  'WAGES_AS_EXPENSE',
]);
export const accountingControl = z.object({
  key: controlKey,
  /** `UNAVAILABLE`: the other module gives no figure to compare. */
  status: z.enum(['OK', 'WARNING', 'ERROR', 'UNAVAILABLE']),
  /** The accounts' figure, or a count. */
  accounting: z.string(),
  /** What the sub-ledger or the rule expects. */
  expected: z.string().nullable(),
  difference: z.string().nullable(),
  accountCode: z.string().nullable(),
  /** Names the cashbox or bank account. */
  detail: z.string().nullable(),
});
export type AccountingControl = z.infer<typeof accountingControl>;
export const accountingControls = {
  get: endpoint({
    id: 'accountingControls.get',
    method: 'GET',
    path: '/api/v1/accounting-controls',
    access: { ...read, gate },
    query: z.strictObject({ asOf: fiscalDate }),
    response: z.object({ asOf: fiscalDate, items: z.array(accountingControl) }),
  }),
};

export const financialLine = z.object({
  /** `A.STOCKS`, `T.70`. The screens translate it. */
  key: z.string(),
  level: z.enum(['HEADING', 'LINE', 'SUBTOTAL', 'TOTAL']),
  /** Assets only. */
  gross: decimalString.nullable(),
  depreciation: decimalString.nullable(),
  amount: decimalString.nullable(),
  previous: decimalString.nullable(),
  /** Accounts that make up the amount. */
  accounts: z.array(z.object({ code: z.string(), amount: decimalString })),
});
export type FinancialLine = z.infer<typeof financialLine>;
export const financialStatements = {
  get: endpoint({
    id: 'financialStatements.get',
    method: 'GET',
    path: '/api/v1/financial-statements',
    access: { ...read, gate },
    query: z.strictObject({ yearId: uuid, asOf: fiscalDate.optional() }),
    response: z.object({
      company: z.object({
        legalName: z.string(),
        legalNameAr: z.string().nullable(),
        nif: z.string(),
        rc: z.string(),
        address: z.string(),
      }),
      startsOn: fiscalDate,
      asOf: fiscalDate,
      previousAsOf: fiscalDate.nullable(),
      provisional: z.boolean(),
      assets: z.array(financialLine),
      liabilities: z.array(financialLine),
      income: z.array(financialLine),
      /** Total assets minus total liabilities. Zero, or a figure is missing. */
      difference: decimalString,
    }),
  }),
};

export const exportKind = z.enum(['entries', 'ledger', 'trial-balance', 'journal-totals']);
export const accountingExports = {
  /** Text with semicolons and decimal commas, as French Excel opens it. */
  get: endpoint({
    id: 'accountingExports.get',
    method: 'GET',
    path: '/api/v1/accounting-exports/:kind',
    access: { ...read, gate, allowedUntil: 'ARCHIVED' },
    params: z.strictObject({ kind: exportKind }),
    query: z.strictObject(range),
    response: z.object({ fileName: z.string(), content: z.string() }),
  }),
};

// The accountant's portal -------------------------------------------------------------

/** One card per company the accountant may open. Names come from `me.dossiers`. */
export const accountantPortal = {
  get: endpoint({
    id: 'accountantPortal.get',
    method: 'GET',
    path: '/api/v1/accountant-portal',
    access: { audience: 'tenant', permission: 'accounting.portal.read', gate: portalGate },
    response: z.object({
      companies: z.array(
        z.object({
          dossierId: uuid,
          ready: z.boolean(),
          yearLabel: z.string().nullable(),
          periods: z.array(z.object({ startsOn: fiscalDate, status: periodStatus })),
          lastEntryDate: fiscalDate.nullable(),
          waiting: count,
          failed: count,
          drafts: count,
          /** Current year, from accounts 70 and from classes 6 and 7. */
          sales: decimalString,
          result: decimalString,
        }),
      ),
    }),
  }),
};
