import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { fileAnswer } from './files.js';
import { fiscalDate, idParams, instant, pageOf, pageQuery, uuid } from './primitives.js';

/** Hash chains, seals, the verifier and the DGI pack. fiscal-dz.md, sections 4 and 11. */

const read = { audience: 'tenant', permission: 'audit.chain.read' } as const;
const verify = { audience: 'tenant', permission: 'audit.chain.verify' } as const;
/** A read-only or archived customer can always export. */
const pack = {
  audience: 'tenant',
  permission: 'audit.pack.export',
  allowedUntil: 'ARCHIVED',
} as const;
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
/** Position in a chain, as plain digits. */
const position = z.string().regex(/^\d+$/);

export const chainRecordType = z.enum([
  'SALES_DOCUMENT',
  'PURCHASE_DOCUMENT',
  'STOCK_OPERATION',
  'TREASURY_TRANSACTION',
  'DAILY_CLOSING',
  'PAYROLL_RUN',
  'G50_FILING',
  'ACCOUNTING_PERIOD_LOCK',
  'CHAIN_EVENT',
]);

/** Translated as `audit.findings.<code>`. */
export const findingCode = z.enum([
  'SEQ_GAP',
  'SEQ_DUP',
  'PREV_MISMATCH',
  'PAYLOAD_MISMATCH',
  'RECORD_MISMATCH',
  'HEAD_MISMATCH',
  'ROW_MISMATCH',
  'ROW_MISSING',
  'ROW_UNCHAINED',
  'NUMBER_GAP',
  'DATE_REGRESSION',
  'RULESET_MISMATCH',
  'SEAL_MISMATCH',
  'SIGNATURE_INVALID',
  'TOTALS_MISMATCH',
]);

export const finding = z.object({
  code: findingCode,
  sequenceNo: position.nullable(),
  recordType: chainRecordType.nullable(),
  recordId: uuid.nullable(),
  /** Document number, field that differs, expected and found values. */
  detail: z.record(z.string(), z.string()),
});

export const verificationReport = z.object({
  id: uuid,
  at: instant,
  /** Null for the nightly check. */
  by: z.string().nullable(),
  result: z.enum(['VALID', 'BROKEN']),
  chainId: uuid,
  fromSequenceNo: position,
  toSequenceNo: position,
  firstBrokenSequenceNo: position.nullable(),
  /** The first 200, in chain order. */
  findings: z.array(finding),
  findingsCount: z.int(),
  /**
   * Record types whose rows were rebuilt and compared with the hashed text, field by field.
   * For the others, only the stamp on the row was compared.
   */
  comparedTypes: z.array(chainRecordType),
});

export const chainState = z.object({
  id: uuid,
  node: z.object({ code: z.string(), name: z.string() }),
  status: z.enum(['ACTIVE', 'CLOSED', 'QUARANTINED']),
  length: position,
  headHash: sha256,
  lastRecordAt: instant.nullable(),
  lastVerification: verificationReport.omit({ findings: true, comparedTypes: true }).nullable(),
});

export const sealView = z.object({
  sealNo: position,
  sealHash: sha256,
  sealedAt: instant,
  /** Null until the control plane has countersigned. Only then does it prove more than the chain. */
  countersignedAt: instant.nullable(),
});

export const integrity = {
  state: endpoint({
    id: 'integrity.state',
    method: 'GET',
    path: '/api/v1/integrity',
    access: read,
    response: z.object({
      chains: z.array(chainState),
      lastSeal: sealView.nullable(),
      lastCountersignedSeal: sealView.nullable(),
    }),
  }),
  /** Checks every chain of the company, from its first entry. It never repairs anything. */
  verify: endpoint({
    id: 'integrity.verify',
    method: 'POST',
    path: '/api/v1/integrity/verifications',
    access: verify,
    response: z.object({ reports: z.array(verificationReport) }),
    status: 201,
  }),
  report: endpoint({
    id: 'integrity.report',
    method: 'GET',
    path: '/api/v1/integrity/verifications/:id',
    access: read,
    params: idParams,
    response: verificationReport,
  }),
  /** Finds the entry of a printed document, from the start of its hash: paper shows 16 characters. */
  lookup: endpoint({
    id: 'integrity.lookup',
    method: 'GET',
    path: '/api/v1/integrity/lookup',
    access: read,
    query: z.strictObject({ recordHash: z.string().regex(/^[0-9a-f]{16,64}$/) }),
    response: z.object({
      chainId: uuid,
      sequenceNo: position,
      recordType: chainRecordType,
      recordId: uuid,
      documentNumber: z.string().nullable(),
      occurredAt: instant,
    }),
  }),
  /** What the software publisher signed for this customer, newest first. */
  commitments: endpoint({
    id: 'integrity.commitments',
    method: 'GET',
    path: '/api/v1/integrity/commitments',
    access: { ...read, allowedUntil: 'ARCHIVED' },
    response: z.object({
      items: z.array(z.object({ id: uuid, appVersion: z.string(), issuedOn: fiscalDate })),
    }),
  }),
  /** The signed PDF. Not found on a customer's own server until it has reached the cloud once. */
  commitmentDocument: endpoint({
    id: 'integrity.commitmentDocument',
    method: 'GET',
    path: '/api/v1/integrity/commitments/:id/document',
    access: { ...read, allowedUntil: 'ARCHIVED' },
    params: idParams,
    response: fileAnswer,
    download: true,
  }),
};

export const auditPack = z.object({
  id: uuid,
  periodStart: fiscalDate,
  periodEnd: fiscalDate,
  status: z.enum(['QUEUED', 'RUNNING', 'READY', 'FAILED']),
  requestedAt: instant,
  requestedBy: z.string().nullable(),
  completedAt: instant.nullable(),
  recordsCount: z.int().nullable(),
  manifestSha256: sha256.nullable(),
  /** Keep the file until then: six full years, or ten for the accounts. */
  retainUntil: fiscalDate,
  file: z.object({ name: z.string(), sizeBytes: z.int(), sha256 }).nullable(),
});

export const auditPacks = {
  list: endpoint({
    id: 'auditPacks.list',
    method: 'GET',
    path: '/api/v1/audit-packs',
    access: pack,
    query: pageQuery.omit({ q: true }),
    response: pageOf(auditPack),
  }),
  get: endpoint({
    id: 'auditPacks.get',
    method: 'GET',
    path: '/api/v1/audit-packs/:id',
    access: pack,
    params: idParams,
    response: auditPack,
  }),
  /** The ZIP. Not found until the status is READY. */
  file: endpoint({
    id: 'auditPacks.file',
    method: 'GET',
    path: '/api/v1/audit-packs/:id/file',
    access: pack,
    params: idParams,
    response: fileAnswer,
    download: true,
  }),
  /** Built in the background. Allowed when a chain is broken: the report says so first. */
  request: endpoint({
    id: 'auditPacks.request',
    method: 'POST',
    path: '/api/v1/audit-packs',
    access: pack,
    body: z
      .object({ periodStart: fiscalDate, periodEnd: fiscalDate })
      .refine((p) => p.periodStart <= p.periodEnd, 'period_reversed'),
    response: auditPack,
    status: 202,
    idempotent: true,
  }),
};
