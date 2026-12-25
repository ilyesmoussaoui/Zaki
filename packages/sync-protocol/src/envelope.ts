import type { ChainLink, Envelope, QuarantineReason } from '@zaki/contracts';
import { canonicalize, sha256Hex, type CanonicalValue } from '@zaki/fiscal-engine';
import { verifySignature, type Signer } from './keys.js';

export interface NodeIdentity {
  readonly tenantId: string;
  readonly nodeId: string;
}

/** An envelope before the device signs it. */
export type UnsignedEnvelope = Omit<Envelope, 'signature' | 'records'> & {
  readonly records: readonly Omit<ChainLink, 'signature'>[];
};

/**
 * The text a device signs. It names the tenant and the device, so an envelope cannot be replayed
 * as another device's, and it covers every record hash, so a record cannot be moved.
 */
export function envelopeText(who: NodeIdentity, envelope: UnsignedEnvelope): string {
  const content = canonicalize({
    payload: envelope.payload as CanonicalValue,
    records: envelope.records.map((r) => r.recordHash),
  });
  return [
    'ZAKI-ENVELOPE-1',
    who.tenantId,
    who.nodeId,
    envelope.nodeSeq,
    envelope.type,
    envelope.createdAt,
    sha256Hex(content),
  ].join('\n');
}

export async function signEnvelope(
  who: NodeIdentity,
  envelope: UnsignedEnvelope,
  signer: Signer,
): Promise<Envelope> {
  const records = await Promise.all(
    envelope.records.map(async (r) => ({ ...r, signature: await signer.sign(r.recordHash) })),
  );
  return { ...envelope, records, signature: await signer.sign(envelopeText(who, envelope)) };
}

/** Head of the device's chain: what the next record must follow. */
export interface ChainHead {
  readonly chainId: string;
  readonly sequenceNo: bigint;
  readonly recordHash: string;
}

/** docs/spec/fiscal-dz.md, section 4.1. */
export const recordHashOf = (
  chainId: string,
  link: Pick<
    ChainLink,
    'sequenceNo' | 'prevHash' | 'recordType' | 'recordId' | 'occurredAt' | 'payloadHash'
  >,
): string =>
  sha256Hex(
    [
      'ZAKI-ISCA-1',
      chainId,
      link.sequenceNo,
      link.prevHash,
      link.recordType,
      link.recordId,
      link.occurredAt,
      link.payloadHash,
    ].join('\n'),
  );

export type Checked =
  | { readonly ok: true; readonly head: ChainHead }
  | { readonly ok: false; readonly reason: QuarantineReason };

/** Signature first, then every record against the chain. Business rules are not looked at. */
export async function verifyEnvelope(
  who: NodeIdentity,
  publicKey: string,
  head: ChainHead,
  envelope: Envelope,
): Promise<Checked> {
  const fail = (reason: QuarantineReason): Checked => ({ ok: false, reason });
  let text: string;
  try {
    text = envelopeText(who, envelope);
  } catch {
    return fail('PAYLOAD_NOT_CANONICAL');
  }
  if (!(await verifySignature(text, envelope.signature, publicKey))) {
    return fail('SIGNATURE_INVALID');
  }
  let current = head;
  for (const record of envelope.records) {
    if (BigInt(record.sequenceNo) !== current.sequenceNo + 1n) return fail('CHAIN_SEQUENCE_BROKEN');
    if (record.prevHash !== current.recordHash) return fail('CHAIN_LINK_BROKEN');
    if (sha256Hex(record.canonicalText) !== record.payloadHash) {
      return fail('RECORD_PAYLOAD_MISMATCH');
    }
    if (recordHashOf(head.chainId, record) !== record.recordHash) {
      return fail('RECORD_HASH_MISMATCH');
    }
    if (!(await verifySignature(record.recordHash, record.signature, publicKey))) {
      return fail('RECORD_SIGNATURE_INVALID');
    }
    current = {
      chainId: head.chainId,
      sequenceNo: BigInt(record.sequenceNo),
      recordHash: record.recordHash,
    };
  }
  return { ok: true, head: current };
}
