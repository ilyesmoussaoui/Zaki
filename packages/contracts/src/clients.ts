import { z } from 'zod';
import { customFieldsInput, customFieldsOutput } from './custom-fields.js';
import { endpoint } from './endpoint.js';
import { gated } from './gating.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  noContent,
  pageOf,
  pageQuery,
  positiveDecimalString,
  uuid,
  version,
} from './primitives.js';

/**
 * Clients and what they owe. A client is a partner of the tenant with commercial terms in each
 * company: identity is shared by the group, ceiling and debt belong to `x-dossier-id`.
 */

export const legalForm = z.enum([
  'PERSONNE_PHYSIQUE',
  'EURL',
  'SARL',
  'SPA',
  'SPAS',
  'SNC',
  'SCS',
  'SCA',
  'COOPERATIVE',
  'EPE',
  'GROUPEMENT',
  'AUTRE',
]);
export const partnerKind = z.enum(['COMPANY', 'INDIVIDUAL', 'PUBLIC_BODY', 'FOREIGN']);
/** `INHERIT` follows the flag `hard_block_credit_limit`. */
export const creditPolicy = z.enum(['INHERIT', 'WARN', 'BLOCK', 'UNLIMITED']);
export const verificationKind = z.enum(['RC', 'NIF', 'NIS', 'AI']);
/** `STALE`: verified more than 12 months ago. A changed number is `UNVERIFIED` again by itself. */
export const verificationState = z.enum(['UNVERIFIED', 'VERIFIED', 'STALE', 'INVALID']);

export const exposure = z.object({
  /** Null when the client has no ceiling (`UNLIMITED`). */
  limit: decimalString.nullable(),
  /** Validated invoices, avoirs and payments. Negative when we owe the client. */
  balance: decimalString,
  /** Delivered on BL, not invoiced yet, TTC. */
  uninvoiced: decimalString,
  /** Cheques and drafts received but not cashed. They settle invoices, but the risk remains. */
  checks: decimalString,
  /** `balance + uninvoiced + checks`. */
  total: decimalString,
  /** `limit - total`. Null without a ceiling, negative above it. */
  available: decimalString.nullable(),
});
export type Exposure = z.infer<typeof exposure>;

export const verificationSummary = z.object({ rc: verificationState, nif: verificationState });

/** One line of the F4 list and of the client list. */
export const clientSummary = z.object({
  id: uuid,
  code: z.string(),
  kind: partnerKind,
  legalName: z.string(),
  legalNameAr: z.string().nullable(),
  tradeName: z.string().nullable(),
  wilayaCode: z.string().nullable(),
  commune: z.object({ nameFr: z.string(), nameAr: z.string() }).nullable(),
  phone: z.string().nullable(),
  rc: z.string().nullable(),
  nif: z.string().nullable(),
  verification: verificationSummary,
  priceTierId: uuid.nullable(),
  /** Goes on every new document of the client. */
  salesRepId: uuid.nullable(),
  paymentTermDays: z.int(),
  isBlocked: z.boolean(),
  flaggedForBouncedCheck: z.boolean(),
  exposure,
  archivedAt: instant.nullable(),
});
export type ClientSummary = z.infer<typeof clientSummary>;

export const contact = z.object({
  id: uuid,
  fullName: z.string(),
  jobTitle: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  isPrimary: z.boolean(),
});

export const client = clientSummary.extend({
  isSupplier: z.boolean(),
  legalForm: legalForm.nullable(),
  nis: z.string().nullable(),
  ai: z.string().nullable(),
  dgiRegistrationNo: z.string().nullable(),
  activityLabel: z.string().nullable(),
  address: z.string().nullable(),
  addressAr: z.string().nullable(),
  communeId: uuid.nullable(),
  whatsapp: z.string().nullable(),
  email: z.string().nullable(),
  notes: z.string().nullable(),
  isRegular: z.boolean(),
  creditLimit: decimalString,
  creditPolicy,
  maxOverdueDays: z.int().nullable(),
  blockedReason: z.string().nullable(),
  contacts: z.array(contact),
  customFields: customFieldsOutput,
  /**
   * Identity fields that are missing or look wrong. They never prevent saving, but a missing one
   * stops a BL or a Facture, and two clients with one NIF stop the État 104.
   */
  warnings: z.array(
    z.object({
      field: z.string(),
      code: z.enum(['missing', 'unusual_format', 'used_by_other_client']),
    }),
  ),
  /** Identity and terms change together, under this one version. */
  version,
});
export type Client = z.infer<typeof client>;

const text = (max: number) => z.string().trim().min(1).max(max).nullable().optional();
/** Identifiers stay text: leading zeros matter. The server removes spaces, nothing else. */
const identifier = (max: number) => z.string().trim().min(1).max(max).nullable().optional();

const contactInput = z.object({
  fullName: z.string().trim().min(2).max(160),
  jobTitle: text(120),
  phone: text(60),
  email: z.email().max(254).nullable().optional(),
  isPrimary: z.boolean().default(false),
});

const identityInput = z.object({
  kind: partnerKind.optional(),
  legalName: z.string().trim().min(2).max(240),
  legalNameAr: text(240),
  tradeName: text(240),
  legalForm: legalForm.nullable().optional(),
  rc: identifier(30),
  nif: identifier(20),
  nis: identifier(20),
  ai: identifier(20),
  dgiRegistrationNo: identifier(40),
  activityLabel: text(240),
  address: text(1000),
  addressAr: text(1000),
  wilayaCode: z
    .string()
    .regex(/^\d{2}$/)
    .nullable()
    .optional(),
  communeId: uuid.nullable().optional(),
  phone: text(60),
  whatsapp: text(30),
  email: z.email().max(254).nullable().optional(),
  notes: text(4000),
  /** Replaces the whole list. */
  contacts: z.array(contactInput).max(20).optional(),
  priceTierId: uuid.nullable().optional(),
  salesRepId: uuid.nullable().optional(),
  customFields: customFieldsInput,
  paymentTermDays: z.int().min(0).max(365).optional(),
  /** Repeat client: needed to deliver on BL and invoice once a month (decree 05-468, art. 14). */
  isRegular: z.boolean().optional(),
});

/** Changing any of these also needs `sales.client.credit`. */
const creditInput = z.object({
  creditLimit: positiveDecimalString.optional(),
  creditPolicy: creditPolicy.optional(),
  maxOverdueDays: z.int().min(0).max(3650).nullable().optional(),
});

export const verification = z.object({
  id: uuid,
  kind: verificationKind,
  checkedValue: z.string(),
  status: z.enum(['PENDING', 'VERIFIED', 'INVALID', 'EXPIRED']),
  checkedAt: instant,
  checkedBy: z.string().nullable(),
  method: z.string(),
  proofFileId: uuid.nullable(),
  note: z.string().nullable(),
  /** False when the client's number has changed since this check. */
  isCurrent: z.boolean(),
});

export const agingBuckets = z.object({
  notDue: decimalString,
  d0to30: decimalString,
  d31to60: decimalString,
  d61to90: decimalString,
  over90: decimalString,
  /** Avoirs and payments not matched to an invoice. Zero or negative. */
  unallocated: decimalString,
  /** Sum of all the others, equal to the client's balance. */
  total: decimalString,
});
export type AgingBuckets = z.infer<typeof agingBuckets>;
/** The same, with what no invoice covers yet. It has no due date, so it has no age. */
export const debtBuckets = agingBuckets.extend({
  uninvoicedDeliveries: decimalString,
  /** `total` and the uninvoiced deliveries, as at the foot of the client's statement. */
  totalDue: decimalString,
});
export type DebtBuckets = z.infer<typeof debtBuckets>;

export const ledgerKind = z.enum([
  'OPENING',
  'FACTURE',
  'AVOIR',
  'PAYMENT',
  'REFUND',
  'BOUNCED_CHECK',
  'WRITE_OFF',
  'ADJUSTMENT',
  'REVERSAL',
]);

export const statementLine = z.object({
  id: uuid,
  date: fiscalDate,
  dueDate: fiscalDate.nullable(),
  kind: ledgerKind,
  reference: z.string().nullable(),
  label: z.string().nullable(),
  debit: decimalString,
  credit: decimalString,
  /** Running balance after this line. */
  balance: decimalString,
  salesDocumentId: uuid.nullable(),
  paymentId: uuid.nullable(),
});
export const statement = z.object({
  clientId: uuid,
  from: fiscalDate,
  to: fiscalDate,
  openingBalance: decimalString,
  totalDebit: decimalString,
  totalCredit: decimalString,
  closingBalance: decimalString,
  /** Delivered by the end of `to` and not invoiced by then: owed, but not in the lines. */
  uninvoicedDeliveries: decimalString,
  /** Closing balance and uninvoiced deliveries. Negative: we owe the client. */
  totalDue: decimalString,
  lines: z.array(statementLine),
});

/** A debt that is not fully settled: what a payment can be matched to. */
export const clientOpenItem = z.object({
  /** Give this id to the payment screen. */
  entryId: uuid,
  kind: ledgerKind,
  reference: z.string().nullable(),
  salesDocumentId: uuid.nullable(),
  date: fiscalDate,
  dueDate: fiscalDate,
  daysOverdue: z.int(),
  amount: decimalString,
  settled: decimalString,
  remaining: decimalString,
});

const read = { audience: 'tenant', permission: 'sales.client.read' } as const;
const manage = { audience: 'tenant', permission: 'sales.client.manage' } as const;
const receivable = { audience: 'tenant', permission: 'sales.receivable.read' } as const;

export const clients = {
  /** F4 and the client list. `q` matches code, names, NIF, RC and phone. */
  list: endpoint({
    id: 'clients.list',
    method: 'GET',
    path: '/api/v1/clients',
    access: read,
    query: pageQuery.extend({
      state: z.enum(['ACTIVE', 'BLOCKED', 'ARCHIVED']).optional(),
      wilayaCode: z
        .string()
        .regex(/^\d{2}$/)
        .optional(),
      /** Active clients whose RC or NIF is missing, unverified, invalid or checked too long ago. */
      verification: z.enum(['DUE']).optional(),
    }),
    response: pageOf(clientSummary),
  }),
  get: endpoint({
    id: 'clients.get',
    method: 'GET',
    path: '/api/v1/clients/:id',
    access: read,
    params: idParams,
    response: client,
  }),
  create: endpoint({
    id: 'clients.create',
    method: 'POST',
    path: '/api/v1/clients',
    access: manage,
    /** Without `code` the server gives the next one, such as `C00042`. */
    body: identityInput.extend({
      ...creditInput.shape,
      code: z.string().trim().min(1).max(30).optional(),
    }),
    response: client,
    status: 201,
    idempotent: true,
  }),
  /** Gives an existing supplier, or a client of another company of the group, terms here. */
  open: endpoint({
    id: 'clients.open',
    method: 'POST',
    path: '/api/v1/clients/:id/open',
    access: manage,
    params: idParams,
    response: client,
  }),
  update: endpoint({
    id: 'clients.update',
    method: 'PATCH',
    path: '/api/v1/clients/:id',
    access: manage,
    params: idParams,
    body: identityInput.partial().extend({ ...creditInput.shape, version }),
    response: client,
  }),
  /** A blocked client can still pay, return goods and receive avoirs. */
  block: endpoint({
    id: 'clients.block',
    method: 'POST',
    path: '/api/v1/clients/:id/block',
    access: { audience: 'tenant', permission: 'sales.client.credit' },
    params: idParams,
    body: z.object({ reason: z.string().trim().min(5).max(500), version }),
    response: client,
  }),
  /** Also clears the bounced-cheque mark. */
  unblock: endpoint({
    id: 'clients.unblock',
    method: 'POST',
    path: '/api/v1/clients/:id/unblock',
    access: { audience: 'tenant', permission: 'sales.client.credit' },
    params: idParams,
    body: z.object({ version }),
    response: client,
  }),
  /** Refused with `resource.in_use` while a balance, a draft or an uninvoiced BL remains. */
  archive: endpoint({
    id: 'clients.archive',
    method: 'POST',
    path: '/api/v1/clients/:id/archive',
    access: manage,
    params: idParams,
    body: z.object({ version }),
    response: noContent,
    status: 204,
  }),
  /** The debt a client brings from the previous software. One per client and company. */
  setOpeningBalance: endpoint({
    id: 'clients.setOpeningBalance',
    method: 'POST',
    path: '/api/v1/clients/:id/opening-balance',
    access: { audience: 'tenant', permission: 'sales.client.credit' },
    params: idParams,
    body: z.object({
      /** Negative when we owe the client. */
      amount: decimalString,
      date: fiscalDate,
      dueDate: fiscalDate.optional(),
      reference: z.string().trim().max(120).optional(),
    }),
    response: exposure,
    status: 201,
    idempotent: true,
  }),
  exposure: endpoint({
    id: 'clients.exposure',
    method: 'GET',
    path: '/api/v1/clients/:id/exposure',
    access: read,
    params: idParams,
    response: exposure,
  }),
  statement: endpoint({
    id: 'clients.statement',
    method: 'GET',
    path: '/api/v1/clients/:id/statement',
    access: receivable,
    params: idParams,
    query: z.strictObject({ from: fiscalDate, to: fiscalDate }),
    response: statement,
  }),
  aging: endpoint({
    id: 'clients.aging',
    method: 'GET',
    path: '/api/v1/clients/:id/aging',
    access: receivable,
    params: idParams,
    response: z.object({ asOf: fiscalDate, buckets: agingBuckets }),
  }),
  openItems: endpoint({
    id: 'clients.openItems',
    method: 'GET',
    path: '/api/v1/clients/:id/open-items',
    access: receivable,
    params: idParams,
    response: z.object({ items: z.array(clientOpenItem) }),
  }),
  verifications: endpoint({
    id: 'clients.verifications',
    method: 'GET',
    path: '/api/v1/clients/:id/verifications',
    access: read,
    params: idParams,
    response: z.object({ items: z.array(verification) }),
  }),
  /** Records a check of the client's current number. Append-only (art. 183 ter CIDTA). */
  verify: endpoint({
    id: 'clients.verify',
    method: 'POST',
    path: '/api/v1/clients/:id/verifications',
    access: { audience: 'tenant', permission: 'sales.client.verify' },
    params: idParams,
    body: z.object({
      kind: verificationKind,
      status: z.enum(['VERIFIED', 'INVALID']),
      /** Must equal the number on file, so a check cannot land on a number changed meanwhile. */
      checkedValue: z.string().trim().min(1).max(40),
      method: z.string().trim().min(2).max(80),
      proofFileId: uuid.optional(),
      note: z.string().trim().max(1000).optional(),
    }),
    response: verification,
    status: 201,
    idempotent: true,
  }),
  taxExemptions: endpoint({
    id: 'clients.taxExemptions',
    method: 'GET',
    path: '/api/v1/clients/:id/tax-exemptions',
    access: read,
    params: idParams,
    response: z.object({
      items: z.array(
        z.object({
          id: uuid,
          certificateNumber: z.string(),
          issuedOn: fiscalDate,
          validFrom: fiscalDate,
          validTo: fiscalDate,
          fileId: uuid.nullable(),
        }),
      ),
    }),
  }),
  /** An attestation de franchise de TVA. While valid, the client's lines may use `FRANCHISE`. */
  addTaxExemption: endpoint({
    id: 'clients.addTaxExemption',
    method: 'POST',
    path: '/api/v1/clients/:id/tax-exemptions',
    access: { audience: 'tenant', permission: 'sales.client.verify' },
    params: idParams,
    body: z.object({
      certificateNumber: z.string().trim().min(1).max(80),
      issuedOn: fiscalDate,
      validFrom: fiscalDate,
      validTo: fiscalDate,
      fileId: uuid.optional(),
    }),
    response: z.object({ id: uuid }),
    status: 201,
    idempotent: true,
  }),
};

export const receivables = {
  /** Every client who owes something, invoiced or not: largest overdue first, then largest debt. */
  aging: endpoint({
    id: 'receivables.aging',
    method: 'GET',
    path: '/api/v1/receivables/aging',
    access: receivable,
    query: z.strictObject({
      onlyOverdue: z.enum(['true', 'false']).default('false'),
      cursor: z.string().max(400).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
    response: z.object({
      asOf: fiscalDate,
      totals: debtBuckets,
      items: z.array(
        z.object({
          clientId: uuid,
          code: z.string(),
          legalName: z.string(),
          legalNameAr: z.string().nullable(),
          phone: z.string().nullable(),
          oldestDueDate: fiscalDate.nullable(),
          buckets: debtBuckets,
          /** Cheques received, not cashed. Outside the buckets. */
          checks: gated(decimalString, { flag: 'enable_check_portfolio' }),
        }),
      ),
      nextCursor: z.string().nullable(),
    }),
  }),
};
