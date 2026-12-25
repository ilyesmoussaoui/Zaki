import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import {
  headsText,
  sealGenesis,
  sealHash,
  sha256Hex,
  type ChainHead,
  type Finding,
  type FindingCode,
} from '@zaki/fiscal-engine';
import type { TenantTx } from '../../platform/database/index.js';
import type { Deps, OwnNode } from './ports.js';

/** PEM for the cloud. Other machines give their raw 32 bytes in base64url. */
export function publicKeyOf(text: string): KeyObject | null {
  try {
    return text.includes('BEGIN')
      ? createPublicKey(text)
      : createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: text.trim() }, format: 'jwk' });
  } catch {
    return null;
  }
}

export const signatureIsValid = (key: KeyObject | null, message: Uint8Array, signature: string) =>
  key !== null && verify(null, message, key, Buffer.from(signature, 'base64url'));

const ownNode = (own: OwnNode) =>
  own.kind === 'CLOUD'
    ? { kind: own.kind, status: 'ACTIVE' as const }
    : { kind: own.kind, status: 'ACTIVE' as const, id: own.nodeId };

/**
 * Signs the present end of every chain of a customer. Does nothing when no record was added
 * since the last seal, or when another server looks after the customer.
 */
export async function seal(
  tx: TenantTx,
  deps: Pick<Deps, 'own' | 'sealKey'>,
  tenantId: string,
  now: Date,
): Promise<{ readonly sealNo: bigint; readonly sealHash: string } | null> {
  const node = await tx.syncNode.findFirst({
    where: { ...ownNode(deps.own), dossiers: { some: {} } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  if (!node) return null;
  // The same lock as the trigger, taken before the last seal is read.
  await tx.$queryRaw`
    SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended('zaki-seal:' || ${tenantId}, 0))`;
  const last = await tx.iscaTenantSeal.findFirst({ orderBy: { sealNo: 'desc' } });
  const chains = await tx.iscaChain.findMany({
    where: { headSequenceNo: { gt: 0 } },
    select: { id: true, headSequenceNo: true, headHash: true },
  });
  const text = headsText(
    chains.map((c) => ({
      chainId: c.id,
      sequenceNo: c.headSequenceNo.toString(),
      recordHash: c.headHash,
    })),
  );
  if (chains.length === 0 || text === last?.headsText) return null;
  const sealNo = (last?.sealNo ?? 0n) + 1n;
  const prevHash = last?.sealHash ?? sealGenesis(tenantId);
  const headsHash = sha256Hex(text);
  const hash = sealHash({
    tenantId,
    sealNo: sealNo.toString(),
    prevSealHash: prevHash,
    sealedAt: now.toISOString(),
    headsHash,
  });
  await tx.iscaTenantSeal.create({
    data: {
      tenantId,
      sealNo,
      headsText: text,
      headsHash,
      prevHash,
      sealHash: hash,
      nodeId: node.id,
      signature: sign(null, Buffer.from(hash, 'hex'), deps.sealKey).toString('base64url'),
      sealedAt: now,
      createdAt: now,
    },
  });
  return { sealNo, sealHash: hash };
}

interface StoredHead {
  readonly chain_id: string;
  readonly sequence_no: string;
  readonly record_hash: string;
}

function readHeads(text: string): ChainHead[] | null {
  try {
    return (JSON.parse(text) as StoredHead[]).map((h) => ({
      chainId: h.chain_id,
      sequenceNo: h.sequence_no,
      recordHash: h.record_hash,
    }));
  } catch {
    return null;
  }
}

export interface SealReport {
  /** Defects of the seals themselves, which concern every company of the customer. */
  readonly own: readonly Finding[];
  /** By chain: a sealed record that is gone, or that no longer has the hash that was sealed. */
  readonly byChain: ReadonlyMap<string, readonly Finding[]>;
}

/**
 * Checks every seal. This is what exposes a chain that somebody rewrote from end to end with
 * correct hashes: the seals, and above all their countersigned copies, still hold the old ones.
 */
export async function checkSeals(tx: TenantTx, tenantId: string): Promise<SealReport> {
  const own: Finding[] = [];
  const byChain = new Map<string, Finding[]>();
  const defect = (
    code: FindingCode,
    sequenceNo: string | null,
    detail: Finding['detail'],
  ): Finding => ({ code, sequenceNo, recordType: null, recordId: null, detail });

  const nodes = await tx.syncNode.findMany({ select: { id: true, publicKey: true } });
  const keys = new Map(nodes.map((n) => [n.id, publicKeyOf(n.publicKey)]));
  const chains = new Set((await tx.iscaChain.findMany({ select: { id: true } })).map((c) => c.id));
  let expectedNo = 1n;
  let prevHash = sealGenesis(tenantId);
  for (;;) {
    const page = await tx.iscaTenantSeal.findMany({
      where: { sealNo: { gte: expectedNo } },
      orderBy: { sealNo: 'asc' },
      take: 500,
    });
    const wanted: (ChainHead & { sealNo: string })[] = [];
    for (const s of page) {
      const sealNo = s.sealNo.toString();
      const hash = sealHash({
        tenantId,
        sealNo,
        prevSealHash: prevHash,
        sealedAt: s.sealedAt.toISOString(),
        headsHash: sha256Hex(s.headsText),
      });
      if (s.sealNo !== expectedNo || s.prevHash !== prevHash || s.sealHash !== hash) {
        own.push(
          defect('SEAL_MISMATCH', null, { seal: sealNo, expected: hash, found: s.sealHash }),
        );
      }
      const signed = Buffer.from(s.sealHash, 'hex');
      if (!signatureIsValid(keys.get(s.nodeId) ?? null, signed, s.signature)) {
        own.push(defect('SIGNATURE_INVALID', null, { seal: sealNo }));
      }
      const heads = readHeads(s.headsText);
      if (!heads) own.push(defect('SEAL_MISMATCH', null, { seal: sealNo, field: 'heads_text' }));
      wanted.push(...(heads ?? []).map((h) => ({ ...h, sealNo })));
      prevHash = s.sealHash;
      expectedNo = s.sealNo + 1n;
    }
    if (wanted.length > 0) {
      const entries = await tx.iscaChainEntry.findMany({
        where: {
          OR: wanted.map((h) => ({ chainId: h.chainId, sequenceNo: BigInt(h.sequenceNo) })),
        },
        select: { chainId: true, sequenceNo: true, recordHash: true },
      });
      const present = new Map(entries.map((e) => [`${e.chainId}:${e.sequenceNo}`, e.recordHash]));
      for (const h of wanted) {
        const found = present.get(`${h.chainId}:${h.sequenceNo}`);
        if (found === h.recordHash) continue;
        const detail = { seal: h.sealNo, expected: h.recordHash, found: found ?? '' };
        if (!chains.has(h.chainId)) {
          // Nobody else would report a chain that was removed with all it held.
          own.push(defect('SEAL_MISMATCH', null, { ...detail, chain: h.chainId }));
          continue;
        }
        const list = byChain.get(h.chainId) ?? [];
        list.push(defect('SEAL_MISMATCH', h.sequenceNo, detail));
        byChain.set(h.chainId, list);
      }
    }
    if (page.length < 500) return { own, byChain };
  }
}
