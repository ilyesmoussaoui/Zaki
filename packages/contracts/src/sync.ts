import { z } from 'zod';
import { instant, uuid } from './primitives.js';

/**
 * What a device sends: docs/spec/contracts.md, section 8. One envelope is one user action, for
 * example a sale with its stock issue and its receipt. The receiver applies it in one
 * transaction or not at all, so half a sale can never reach the office.
 */

/** A counter as text. JSON numbers are forbidden in anything that is hashed. */
export const counter = z.string().regex(/^(0|[1-9]\d{0,17})$/, 'counter');
export const sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'sha256');
/** 64 raw bytes in base64url, without padding. */
export const ed25519Signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/, 'signature');
/** 32 raw bytes in base64url, without padding. */
export const ed25519PublicKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'public key');
/** With milliseconds, because the text is hashed. */
export const instantMs = instant.regex(/\.\d{3}Z$/, 'milliseconds');

/** Records that a van may add to its own hash chain. */
export const vanRecordType = z.enum([
  'sales_document',
  'stock_operation',
  'treasury_transaction',
  'daily_closing',
]);
export type VanRecordType = z.infer<typeof vanRecordType>;

/** One entry of the device's hash chain: docs/spec/fiscal-dz.md, section 4. */
export const chainLink = z.strictObject({
  recordType: vanRecordType,
  recordId: uuid,
  documentNumber: z.string().max(60).nullable(),
  sequenceNo: counter,
  occurredAt: instantMs,
  canonicalText: z.string().min(2).max(400_000),
  payloadHash: sha256,
  prevHash: sha256,
  recordHash: sha256,
  /** The device's signature over `recordHash`, kept with the chain entry. */
  signature: ed25519Signature,
});
export type ChainLink = z.infer<typeof chainLink>;

export const envelope = z.strictObject({
  /** Version of this layout. A receiver supports the current one and the one before. */
  protocol: z.literal('1'),
  /** 1, 2, 3… per device, without a hole. */
  nodeSeq: counter,
  type: z.string().regex(/^[a-z]+(\.[a-z_]+)+\.v\d+$/),
  createdAt: instantMs,
  /** Checked against the schema of `type` by whoever applies it. */
  payload: z.record(z.string(), z.unknown()),
  records: z.array(chainLink).max(8),
  signature: ed25519Signature,
});
export type Envelope = z.infer<typeof envelope>;

export const quarantineReason = z.enum([
  'SIGNATURE_INVALID',
  'RECORD_SIGNATURE_INVALID',
  'PAYLOAD_NOT_CANONICAL',
  'RECORD_PAYLOAD_MISMATCH',
  'RECORD_HASH_MISMATCH',
  'CHAIN_SEQUENCE_BROKEN',
  'CHAIN_LINK_BROKEN',
  /** The same `nodeSeq` arrived twice with different content. */
  'SEQUENCE_REUSED',
  'UNKNOWN_TYPE',
  'PAYLOAD_INVALID',
  /** The hashed text does not say what the payload says. */
  'RECORD_CONTENT_MISMATCH',
]);
export type QuarantineReason = z.infer<typeof quarantineReason>;

/** The answer to a batch. The device resends everything after `acknowledged`. */
export const receipt = z.object({
  /** Highest `nodeSeq` stored without a hole before it. */
  acknowledged: counter,
  status: z.enum(['OK', 'QUARANTINED']),
  quarantine: z.object({ nodeSeq: counter, reason: quarantineReason }).nullable(),
  serverTime: instantMs,
});
export type SyncReceipt = z.infer<typeof receipt>;

/** Headers of a request signed by a device. */
export const DEVICE_HEADERS = {
  tenant: 'x-zaki-tenant',
  node: 'x-zaki-node',
  time: 'x-zaki-time',
  nonce: 'x-zaki-nonce',
  signature: 'x-zaki-signature',
} as const;
