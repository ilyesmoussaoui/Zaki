import { sha256Hex } from '@zaki/fiscal-engine';

/**
 * Batches form a hash chain of their own, one per server. The cloud can therefore prove that
 * nothing was left out or swapped on the way, whatever the content.
 */
export interface BatchHeader {
  readonly tenantId: string;
  readonly nodeId: string;
  readonly seq: bigint;
  readonly prevHash: string;
  /** ISO 8601 with milliseconds. */
  readonly sealedAt: string;
  /** SHA-256 of the payload text. */
  readonly payloadHash: string;
}

export const firstPrevHash = (tenantId: string, nodeId: string): string =>
  sha256Hex(['ZAKI-BATCH-1', 'GENESIS', tenantId, nodeId].join('\n'));

export const batchHash = (b: BatchHeader): string =>
  sha256Hex(
    [
      'ZAKI-BATCH-1',
      b.tenantId,
      b.nodeId,
      b.seq.toString(),
      b.prevHash,
      b.sealedAt,
      b.payloadHash,
    ].join('\n'),
  );

/** What a new server signs with its key to be activated. */
export const enrolmentText = (e: {
  readonly code: string;
  readonly publicKey: string;
  readonly version: string;
}): string => ['ZAKI-ENROLMENT-1', e.code, e.publicKey, e.version].join('\n');
