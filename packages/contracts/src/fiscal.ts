import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { fileAnswer } from './files.js';
import {
  decimalString,
  fiscalDate,
  pageOf,
  pageQuery,
  rateString,
  reason,
  uuid,
} from './primitives.js';

/**
 * Legal rates, G50, État 104 and the monthly statements. fiscal-dz.md, sections 2, 9 and 12.
 * Everything here is computed from `tax_entries`, so each figure opens to its documents.
 */

const read = { audience: 'tenant', permission: 'fiscal.declaration.read' } as const;
const manage = { audience: 'tenant', permission: 'fiscal.declaration.manage' } as const;
/** A suspended customer must still be able to meet a legal deadline. */
const file = {
  audience: 'tenant',
  permission: 'fiscal.declaration.file',
  allowedUntil: 'READ_ONLY',
} as const;
const exportAccess = {
  audience: 'tenant',
  permission: 'fiscal.declaration.read',
  allowedUntil: 'ARCHIVED',
} as const;

/** 0 stands for a return or statement that nobody saved yet. */
const rowVersion = z.int().min(0);

/** `2027-01` */
export const taxMonth = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'month');
const year = z.coerce.number().int().min(2000).max(2200);
const monthParams = z.strictObject({ month: taxMonth });
const yearParams = z.strictObject({ year });
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

// Legal rates ------------------------------------------------------------------------------

/** The input of every function in packages/fiscal-engine. */
export const legalContent = z.object({
  tvaRates: z
    .array(
      z.object({
        code: z.string(),
        rate: rateString,
        isExempt: z.boolean(),
        legalMentionFr: z.string().nullable(),
        legalMentionAr: z.string().nullable(),
      }),
    )
    .readonly(),
  stampBrackets: z
    .array(
      z.object({
        lowerExclusive: decimalString,
        upperInclusive: decimalString.nullable(),
        dutyPerTranche: decimalString,
      }),
    )
    .readonly(),
  irgBrackets: z
    .array(
      z.object({
        lowerExclusive: decimalString,
        upperInclusive: decimalString.nullable(),
        rate: rateString,
      }),
    )
    .readonly(),
  contributionRates: z
    .array(
      z.object({
        scheme: z.string(),
        payer: z.enum(['EMPLOYEE', 'EMPLOYER']),
        rate: rateString,
        baseCode: z.string(),
      }),
    )
    .readonly(),
  paymentModes: z
    .array(z.object({ mode: z.string(), isStampable: z.boolean(), requiresReference: z.boolean() }))
    .readonly(),
  parameters: z
    .array(
      z.object({
        key: z.string(),
        valueNumeric: decimalString.nullable(),
        valueText: z.string().nullable(),
        legalReference: z.string().nullable(),
        /** A: read in the law. B: a source that cites it. C: usual practice. */
        confidence: z.enum(['A', 'B', 'C']),
      }),
    )
    .readonly(),
  g50Lines: z
    .array(
      z.object({
        internalKey: z.string(),
        officialCode: z.string().nullable(),
        labelFr: z.string(),
        labelAr: z.string(),
        position: z.int(),
      }),
    )
    .readonly(),
});

export const legalRates = {
  /** The ruleset in force on a date. `fiscal.ruleset_missing` when none is published. */
  forDate: endpoint({
    id: 'legalRates.forDate',
    method: 'GET',
    path: '/api/v1/legal-rates',
    access: { audience: 'tenant' },
    query: z.strictObject({ date: fiscalDate }),
    response: z.object({
      id: uuid,
      code: z.string(),
      version: z.int(),
      legalReference: z.string(),
      effectiveFrom: fiscalDate,
      effectiveTo: fiscalDate.nullable(),
      sha256,
      content: legalContent,
    }),
  }),
};

// Shared -----------------------------------------------------------------------------------

export const filingStatus = z.enum(['OPEN', 'READY', 'FILED']);
export type FilingStatus = z.infer<typeof filingStatus>;

/** BLOCKER: must be solved first. WARNING: may be accepted. OK: checked, nothing to do. */
export const checkSeverity = z.enum(['BLOCKER', 'WARNING', 'OK']);

/** Translated as `fiscal.checks.<code>`, with these parameters. */
export const declarationCheck = z.object({
  code: z.enum([
    // G50
    'UNINVOICED_DELIVERIES',
    'CASHBOX_NOT_CLOSED',
    'SUPPLIER_IDENTITY_MISSING',
    'CASH_OVER_LIMIT',
    'PURCHASES_NOT_ENTERED',
    'LATE_COLLECTED_TAX',
    'VAN_NOT_SYNCED',
    'PREVIOUS_MONTH_NOT_FILED',
    'CREDIT_CHANGED',
    'EXPIRED_DEDUCTION',
    'MONTH_NOT_OVER',
    'PRORATA_MISSING',
    'OFFICIAL_CODES_UNCONFIRMED',
    'CHAIN_VERIFIED',
    'CHAIN_NOT_VERIFIED',
    'CHAIN_BROKEN',
    // Client statements
    'NIF_MISSING',
    'RC_MISSING',
    'NAME_MISSING',
    'ADDRESS_MISSING',
    'AI_MISSING',
    'DGI_NUMBER_MISSING',
    'NIF_SHARED',
    'NIF_FORMAT',
    'RC_FORMAT',
    'NEVER_VERIFIED',
    'VERIFICATION_STALE',
    'VERIFICATION_INVALID',
    'NEGATIVE_TOTAL',
    'IDENTITY_CHANGED',
    'G50_NOT_FILED',
    'RECONCILIATION_GAP',
    'YEAR_NOT_OVER',
    /** The entries behind a filed statement moved after it was filed. */
    'FIGURES_CHANGED',
  ]),
  severity: checkSeverity,
  /** How many documents, clients or months are concerned. */
  count: z.int(),
  params: z.record(z.string(), z.string()),
});
export type DeclarationCheck = z.infer<typeof declarationCheck>;

const figures = z.object({
  base: decimalString,
  amount: decimalString,
  /** Different documents behind the figure. */
  documents: z.int(),
});

const filingInput = z.object({
  version: rowVersion,
  /** Day the return was sent on Jibayatic. */
  filedOn: fiscalDate,
  /** Receipt number given by the tax portal. */
  reference: z.string().trim().min(1).max(120),
});

// G50 --------------------------------------------------------------------------------------

export const g50Line = figures.extend({
  /** `SALES_TVA19`, `STAMP_DUTY`... One line per legal rate. */
  key: z.string(),
  /** Null until an accountant supplies the current form. */
  officialCode: z.string().nullable(),
  labelFr: z.string(),
  labelAr: z.string(),
  rate: rateString.nullable(),
  /** Sales lines: the part that comes from avoirs. Zero or negative, and already in `amount`. */
  avoirs: figures.nullable(),
  /** False for the computed lines, which have no document of their own. */
  hasEntries: z.boolean(),
});

export const g50Totals = z.object({
  turnover: decimalString,
  turnoverExempt: decimalString,
  collected: decimalString,
  regularisation: decimalString,
  /** Purchases of the month, equipment included. */
  deductible: decimalString,
  deductibleLate: decimalString,
  creditBroughtForward: decimalString,
  creditCarriedForward: decimalString,
  tvaDue: decimalString,
  stampDuty: decimalString,
  irg: decimalString,
  other: decimalString,
  toPay: decimalString,
});

export const nonDeductibleReason = z.enum([
  'CASH_OVER_LIMIT',
  'EXEMPT_USE',
  'MISSING_IDENTITY',
  'PRORATA',
  'EXPIRED',
]);

export const g50Month = z.object({
  month: taxMonth,
  status: filingStatus,
  /** 0 for the first return, then one more for each corrective return. */
  revision: z.int(),
  /** Null when no legal ruleset is published for the month. */
  dueDate: fiscalDate.nullable(),
  toPay: decimalString,
  filedOn: fiscalDate.nullable(),
});

export const g50Detail = g50Month.extend({
  dueDate: fiscalDate,
  /** Send it back with every change. 0 until the return is first saved. */
  version: rowVersion,
  lines: z.array(g50Line),
  /** TVA on purchases that may not be deducted. Shown, never added. `amount` is what is lost. */
  refused: z.array(figures.extend({ reason: nonDeductibleReason })),
  totals: g50Totals,
  checks: z.array(declarationCheck),
  /** True when the credit was typed, because the month before is not in Zaki. */
  creditIsManual: z.boolean(),
  reference: z.string().nullable(),
  ruleset: z.object({ code: z.string(), version: z.int() }),
  proof: z.object({ sequenceNo: z.string(), recordHash: sha256 }).nullable(),
});
export type G50Detail = z.input<typeof g50Detail>;

export const taxEntry = z.object({
  id: uuid,
  kind: z.enum([
    'TVA_COLLECTED',
    'TVA_DEDUCTIBLE',
    'TVA_REGULARISATION',
    'STAMP_DUTY',
    'IRG_WITHHELD',
  ]),
  source: z.enum([
    'SALES_DOCUMENT',
    'PURCHASE_DOCUMENT',
    'PAYMENT',
    'PAYROLL_RUN',
    'EXPENSE',
    'IMPORT_CHARGE',
    'MANUAL',
  ]),
  sourceId: uuid,
  documentNumber: z.string().nullable(),
  documentDate: fiscalDate.nullable(),
  taxPointDate: fiscalDate,
  partnerId: uuid.nullable(),
  partnerName: z.string().nullable(),
  partnerNif: z.string().nullable(),
  rate: rateString.nullable(),
  base: decimalString,
  amount: decimalString,
  /** What counts on the return, after the prorata. Zero when refused. */
  counted: decimalString,
  isLate: z.boolean(),
  nonDeductibleReason: nonDeductibleReason.nullable(),
});

export const g50 = {
  /** From the first month in Zaki to the current one. Other months are left out. */
  year: endpoint({
    id: 'g50.year',
    method: 'GET',
    path: '/api/v1/g50',
    access: read,
    query: z.strictObject({ year }),
    response: z.object({ year: z.int(), months: z.array(g50Month) }),
  }),
  get: endpoint({
    id: 'g50.get',
    method: 'GET',
    path: '/api/v1/g50/:month',
    access: read,
    params: monthParams,
    response: g50Detail,
  }),
  /** The documents behind a line. */
  entries: endpoint({
    id: 'g50.entries',
    method: 'GET',
    path: '/api/v1/g50/:month/entries',
    access: read,
    params: monthParams,
    query: pageQuery.omit({ q: true }).extend({
      /** A line key, or `REFUSED`. */
      line: z.string().max(60),
      part: z.enum(['ALL', 'INVOICES', 'AVOIRS']).default('ALL'),
    }),
    response: pageOf(taxEntry),
  }),
  /** The figures Zaki cannot know. Refused once the return is ready or filed. */
  adjust: endpoint({
    id: 'g50.adjust',
    method: 'PATCH',
    path: '/api/v1/g50/:month',
    access: manage,
    params: monthParams,
    body: z.object({
      version: rowVersion,
      /** IBS or IRG instalment, and other taxes paid with the same return. */
      other: z
        .string()
        .regex(/^\d{1,14}(\.\d{1,2})?$/)
        .optional(),
      /** Only for the first month in Zaki. Later the credit follows from the month before. */
      creditBroughtForward: z
        .string()
        .regex(/^\d{1,14}(\.\d{1,2})?$/)
        .optional(),
    }),
    response: g50Detail,
  }),
  /** Refused while a check is a BLOCKER. Filing then checks that no figure moved since. */
  markReady: endpoint({
    id: 'g50.markReady',
    method: 'POST',
    path: '/api/v1/g50/:month/ready',
    access: manage,
    params: monthParams,
    body: z.object({ version: rowVersion }),
    response: g50Detail,
  }),
  reopen: endpoint({
    id: 'g50.reopen',
    method: 'POST',
    path: '/api/v1/g50/:month/reopen',
    access: manage,
    params: monthParams,
    body: z.object({ version: rowVersion }),
    response: g50Detail,
  }),
  /** Final. The return enters the hash chain, and later documents go to the next open month. */
  file: endpoint({
    id: 'g50.file',
    method: 'POST',
    path: '/api/v1/g50/:month/file',
    access: file,
    params: monthParams,
    body: filingInput,
    response: g50Detail,
    idempotent: true,
  }),
  /** Opens a corrective return next to the filed one. */
  rectify: endpoint({
    id: 'g50.rectify',
    method: 'POST',
    path: '/api/v1/g50/:month/rectify',
    access: file,
    params: monthParams,
    body: z.object({ reason }),
    response: g50Detail,
    status: 201,
    idempotent: true,
  }),
  /** The worksheet in Excel, with every entry behind it. */
  export: endpoint({
    id: 'g50.export',
    method: 'GET',
    path: '/api/v1/g50/:month/export',
    access: exportAccess,
    params: monthParams,
    response: fileAnswer,
    download: true,
  }),
};

/** Share of TVA a company may deduct when it also makes exempt sales. */
const prorataView = z.object({
  year: z.int(),
  /** Percent. Null when nobody set one: everything is deductible. */
  rate: rateString.nullable(),
  /** From the sales of the year before, rounded up to a whole percent. Null without sales. */
  proposedRate: rateString.nullable(),
});
export const tvaProrata = {
  get: endpoint({
    id: 'tvaProrata.get',
    method: 'GET',
    path: '/api/v1/tva-prorata/:year',
    access: read,
    params: yearParams,
    response: prorataView,
  }),
  /** Applies to purchases entered from now on. */
  set: endpoint({
    id: 'tvaProrata.set',
    method: 'PUT',
    path: '/api/v1/tva-prorata/:year',
    access: manage,
    params: yearParams,
    body: z.object({
      rate: z.string().regex(/^(\d{1,2}|100)$/, 'whole_percent'),
    }),
    response: prorataView,
  }),
};

// État 104 and monthly statements -------------------------------------------------------------

export const statementRow = z.object({
  /** Position in the exported file. */
  lineNo: z.int(),
  partnerId: uuid.nullable(),
  name: z.string(),
  nif: z.string().nullable(),
  rc: z.string().nullable(),
  ai: z.string().nullable(),
  address: z.string().nullable(),
  /** Monthly client statement only. */
  dgiRegistrationNo: z.string().nullable(),
  documentNumber: z.string().nullable(),
  documentDate: fiscalDate.nullable(),
  ht: decimalString,
  tva: decimalString,
  issues: z.array(z.object({ code: z.string(), severity: checkSeverity })),
});

const statementSummary = z.object({
  status: filingStatus,
  revision: z.int(),
  dueDate: fiscalDate.nullable(),
  rows: z.int(),
  /** Rows with at least one BLOCKER, and rows with only warnings. */
  toCorrect: z.int(),
  toCheck: z.int(),
  totalHt: decimalString,
  totalTva: decimalString,
  checks: z.array(declarationCheck),
  filedOn: fiscalDate.nullable(),
  reference: z.string().nullable(),
});

const rowsQuery = pageQuery.extend({
  filter: z.enum(['ALL', 'TO_CORRECT', 'TO_CHECK']).default('ALL'),
});

/** Annual, one row per client NIF (art. 183 ter CIDTA). */
export const etat104 = {
  get: endpoint({
    id: 'etat104.get',
    method: 'GET',
    path: '/api/v1/etat-104/:year',
    access: read,
    params: yearParams,
    response: statementSummary.extend({
      year: z.int(),
      reconciliation: z.object({
        statementTva: decimalString,
        /** Sales to consumers, who are not listed. */
        outsideTva: decimalString,
        g50Tva: decimalString,
        /** Sales of this year declared in a later one, less the reverse. */
        otherYearsTva: decimalString,
        /** Must be zero. */
        gap: decimalString,
      }),
    }),
  }),
  rows: endpoint({
    id: 'etat104.rows',
    method: 'GET',
    path: '/api/v1/etat-104/:year/rows',
    access: read,
    params: yearParams,
    query: rowsQuery,
    response: pageOf(statementRow),
  }),
  /**
   * Excel with the seven legal columns. Refused while a client has a BLOCKER, or the chain is
   * broken. Marked as provisional until the statement is filed, then always the same file.
   */
  export: endpoint({
    id: 'etat104.export',
    method: 'GET',
    path: '/api/v1/etat-104/:year/export',
    access: exportAccess,
    params: yearParams,
    response: fileAnswer,
    download: true,
  }),
  file: endpoint({
    id: 'etat104.file',
    method: 'POST',
    path: '/api/v1/etat-104/:year/file',
    access: file,
    params: yearParams,
    body: filingInput.omit({ version: true }).extend({
      /** Required when the total does not match the G50s. */
      gapExplanation: z.string().trim().min(5).max(2000).optional(),
    }),
    response: z.object({ status: filingStatus, filedOn: fiscalDate }),
    idempotent: true,
  }),
  /** After a mistake in a filed statement: opens a corrective one. */
  rectify: endpoint({
    id: 'etat104.rectify',
    method: 'POST',
    path: '/api/v1/etat-104/:year/rectify',
    access: file,
    params: yearParams,
    body: z.object({ reason }),
    response: z.object({ status: filingStatus, revision: z.int() }),
    status: 201,
    idempotent: true,
  }),
};

/** One line per invoice, from the 2027 bill. Not required until the ruleset says so. */
const monthlySummary = statementSummary.extend({ month: taxMonth, isRequired: z.boolean() });

const monthly = <const Id extends string>(id: Id, path: string) => ({
  get: endpoint({
    id: `${id}.get`,
    method: 'GET',
    path: `${path}/:month`,
    access: read,
    params: monthParams,
    response: monthlySummary,
  }),
  rows: endpoint({
    id: `${id}.rows`,
    method: 'GET',
    path: `${path}/:month/rows`,
    access: read,
    params: monthParams,
    query: rowsQuery,
    response: pageOf(statementRow),
  }),
  export: endpoint({
    id: `${id}.export`,
    method: 'GET',
    path: `${path}/:month/export`,
    access: exportAccess,
    params: monthParams,
    response: fileAnswer,
    download: true,
  }),
  file: endpoint({
    id: `${id}.file`,
    method: 'POST',
    path: `${path}/:month/file`,
    access: file,
    params: monthParams,
    body: filingInput.omit({ version: true }),
    response: z.object({ status: filingStatus, filedOn: fiscalDate }),
    idempotent: true,
  }),
  /** After a mistake in a filed statement: opens a corrective one. */
  rectify: endpoint({
    id: `${id}.rectify`,
    method: 'POST',
    path: `${path}/:month/rectify`,
    access: file,
    params: monthParams,
    body: z.object({ reason }),
    response: z.object({ status: filingStatus, revision: z.int() }),
    status: 201,
    idempotent: true,
  }),
});
export const clientStatements = monthly('clientStatements', '/api/v1/client-statements');
/** Goes with the G50: without it the TVA on purchases is not deductible (art. 29 CTCA). */
export const supplierStatements = monthly('supplierStatements', '/api/v1/supplier-statements');
