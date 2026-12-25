import { nextEntry, type CanonicalValue } from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../platform/database/index.js';
import { AppError, type TenantContext } from '../../platform/kernel/index.js';

export type ChainRecordType = Prisma.IscaChainEntryUncheckedCreateInput['recordType'];
export type ChainScope = Pick<TenantContext, 'tenantId' | 'dossierId' | 'now'>;

export interface NewRecord {
  readonly recordType: ChainRecordType;
  readonly recordId: string;
  /** Printed number, for searching. The hash covers the one in the payload. */
  readonly documentNumber?: string | null;
  /** Defaults to the time of the request. */
  readonly occurredAt?: Date;
  /** Canonical payload of fiscal-dz.md, section 3, from the builder of the record type. */
  readonly payload: { readonly schema: string } & { readonly [key: string]: CanonicalValue };
}

/** To copy onto the validated row, exactly as returned. */
export interface ChainPosition {
  readonly chainId: string;
  readonly sequenceNo: bigint;
  readonly prevHash: string;
  readonly recordHash: string;
}

/** Finds the chain of a company on its own machine. The first record creates it. */
async function homeChain(tx: TenantTx, scope: ChainScope): Promise<string> {
  const { tenantId, dossierId } = scope;
  if (!dossierId) throw new AppError('request.dossier_required');
  const dossier = await tx.dossier.findFirst({
    where: { id: dossierId },
    select: { homeNodeId: true },
  });
  if (!dossier) throw new AppError('resource.not_found');
  const nodeId = dossier.homeNodeId;
  if (!nodeId) throw new AppError('fiscal.node_missing');
  const known = await tx.iscaChain.findFirst({
    where: { dossierId, nodeId },
    select: { id: true },
  });
  if (known) return known.id;
  await tx.$executeRaw`
    INSERT INTO isca_chains (tenant_id, dossier_id, id, node_id, genesis_hash, head_hash)
    SELECT ${tenantId}::uuid, ${dossierId}::uuid, n.id, ${nodeId}::uuid, g.hash, g.hash
      FROM (SELECT uuidv7() AS id) n
     CROSS JOIN LATERAL (
       SELECT zaki_chain_genesis(${tenantId}::uuid, ${dossierId}::uuid, ${nodeId}::uuid, n.id) AS hash
     ) g
    ON CONFLICT (tenant_id, dossier_id, node_id) DO NOTHING`;
  const created = await tx.iscaChain.findFirstOrThrow({
    where: { dossierId, nodeId },
    select: { id: true },
  });
  return created.id;
}

/**
 * Adds one validated record to the chain of its company. Call it last, after the number: the
 * head stays locked until commit. The caller then writes the returned position on its row,
 * and PostgreSQL checks at commit that both agree.
 */
export async function append(
  tx: TenantTx,
  scope: ChainScope,
  record: NewRecord,
): Promise<ChainPosition> {
  const { tenantId } = scope;
  const chainId = await homeChain(tx, scope);
  const [head] = await tx.$queryRaw<
    { head_sequence_no: bigint; head_hash: string; status: string; dossier_id: string }[]
  >`SELECT head_sequence_no, head_hash, status::text, dossier_id::text FROM isca_chains
     WHERE tenant_id = ${tenantId}::uuid AND id = ${chainId}::uuid FOR NO KEY UPDATE`;
  if (!head) throw new Error('The chain disappeared');
  if (head.status !== 'ACTIVE') {
    throw new AppError('audit.chain_not_active', { params: { status: head.status } });
  }
  const occurredAt = record.occurredAt ?? scope.now;
  const entry = nextEntry(
    { chainId, sequenceNo: head.head_sequence_no.toString(), recordHash: head.head_hash },
    {
      recordType: record.recordType.toLowerCase(),
      recordId: record.recordId,
      occurredAt: occurredAt.toISOString(),
      payload: record.payload,
    },
  );
  const sequenceNo = BigInt(entry.sequenceNo);
  await tx.iscaChainEntry.create({
    data: {
      tenantId,
      dossierId: head.dossier_id,
      chainId,
      sequenceNo,
      recordType: record.recordType,
      recordId: record.recordId,
      documentNumber: record.documentNumber ?? null,
      canonicalText: entry.canonicalText,
      payloadHash: entry.payloadHash,
      prevHash: entry.prevHash,
      recordHash: entry.recordHash,
      occurredAt,
      createdAt: scope.now,
    },
  });
  return { chainId, sequenceNo, prevHash: entry.prevHash, recordHash: entry.recordHash };
}
