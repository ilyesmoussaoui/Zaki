import { nextEntry, recordHash, sha256Hex, type ChainEntry } from '@zaki/fiscal-engine';
import type { $Enums, TenantTx } from '../../platform/database/index.js';
import {
  AppError,
  fiscalDateOf,
  type DossierContext,
  type ValidationScope,
} from '../../platform/kernel/index.js';
import type { AuditIsca, ChainStamp } from './contract.js';
import type { OwnNode } from './ports.js';

/** Requests take their time on arrival, so two of them may reach the chain in another order. */
const CLOCK_TOLERANCE_MS = 2 * 60 * 1000;

interface Head {
  readonly id: string;
  readonly node_id: string;
  readonly dossier_id: string;
  readonly status: string;
  readonly head_sequence_no: bigint;
  readonly head_hash: string;
  readonly genesis_hash: string;
}

/** Makes every other validation of this chain wait until commit. */
async function lockChain(
  tx: TenantTx,
  tenantId: string,
  chain: { readonly dossierId: string; readonly nodeId: string },
): Promise<Head | null> {
  const [head] = await tx.$queryRaw<Head[]>`
    SELECT id::text, node_id::text, dossier_id::text, status::text, head_sequence_no, head_hash, genesis_hash
      FROM isca_chains
     WHERE tenant_id = ${tenantId}::uuid AND dossier_id = ${chain.dossierId}::uuid
       AND node_id = ${chain.nodeId}::uuid
       FOR NO KEY UPDATE`;
  return head ?? null;
}

async function createChain(
  tx: TenantTx,
  tenantId: string,
  chain: { readonly dossierId: string; readonly nodeId: string },
): Promise<void> {
  // Two first validations at once: the second waits here, then finds the chain.
  await tx.$executeRaw`
    INSERT INTO isca_chains (tenant_id, dossier_id, id, node_id, genesis_hash, head_hash)
    SELECT ${tenantId}::uuid, ${chain.dossierId}::uuid, n.id, ${chain.nodeId}::uuid, g.hash, g.hash
      FROM (SELECT uuidv7() AS id) n
     CROSS JOIN LATERAL (
       SELECT zaki_chain_genesis(
         ${tenantId}::uuid, ${chain.dossierId}::uuid, ${chain.nodeId}::uuid, n.id) AS hash
     ) g
    ON CONFLICT (tenant_id, dossier_id, node_id) DO NOTHING`;
}

function active(head: Head): Head {
  if (head.status === 'ACTIVE') return head;
  throw new AppError('audit.chain_not_active', { params: { status: head.status } });
}

const scopeOf = (ctx: DossierContext, head: Head): ValidationScope => ({
  tenantId: ctx.tenantId,
  dossierId: ctx.dossierId,
  userId: ctx.userId,
  requestId: ctx.requestId,
  now: ctx.now,
  fiscalDate: ctx.fiscalDate,
  entitlements: ctx.entitlements,
  nodeId: head.node_id,
  chainId: head.id,
});

export interface ChainCalls extends Pick<
  AuditIsca,
  'begin' | 'append' | 'importEntry' | 'openDeviceChain' | 'deviceScope' | 'position'
> {
  /** Ends the chain of a machine for good. Null when it never recorded anything. */
  closeChain(
    tx: TenantTx,
    ctx: DossierContext,
    nodeId: string,
  ): Promise<{ chainId: string; sequenceNo: bigint; recordHash: string } | null>;
}

export function chainCalls(own: OwnNode): ChainCalls {
  /** The machine that validates for this company, once it is known to be this one. */
  async function homeNode(tx: TenantTx, dossierId: string): Promise<string> {
    const dossier = await tx.dossier.findFirst({
      where: { id: dossierId },
      select: {
        homeNode: { select: { id: true, kind: true, status: true } },
      },
    });
    if (!dossier) throw new AppError('resource.not_found');
    const node = dossier.homeNode;
    if (!node) throw new AppError('fiscal.node_missing');
    const isThis =
      node.kind === own.kind &&
      node.status === 'ACTIVE' &&
      (own.kind === 'CLOUD' || node.id === own.nodeId);
    if (!isThis) throw new AppError('fiscal.wrong_node');
    return node.id;
  }

  async function store(
    tx: TenantTx,
    v: ValidationScope,
    entry: ChainEntry,
    record: {
      readonly type: $Enums.ChainRecordType;
      readonly documentNumber: string | null;
      readonly occurredAt: Date;
      readonly signature: string | null;
    },
  ): Promise<ChainStamp> {
    const sequenceNo = BigInt(entry.sequenceNo);
    await tx.iscaChainEntry.create({
      data: {
        tenantId: v.tenantId,
        dossierId: v.dossierId,
        chainId: v.chainId,
        sequenceNo,
        recordType: record.type,
        recordId: entry.recordId,
        documentNumber: record.documentNumber,
        canonicalText: entry.canonicalText,
        payloadHash: entry.payloadHash,
        prevHash: entry.prevHash,
        recordHash: entry.recordHash,
        signature: record.signature,
        occurredAt: record.occurredAt,
        createdAt: v.now,
      },
    });
    return {
      chainId: v.chainId,
      sequenceNo,
      prevHash: entry.prevHash,
      recordHash: entry.recordHash,
      occurredAt: record.occurredAt,
    };
  }

  async function headOf(tx: TenantTx, v: ValidationScope): Promise<Head> {
    const head = await lockChain(tx, v.tenantId, v);
    if (head?.id !== v.chainId) throw new Error('This scope belongs to another chain');
    return active(head);
  }

  return {
    async begin(tx, ctx) {
      const chain = { dossierId: ctx.dossierId, nodeId: await homeNode(tx, ctx.dossierId) };
      let head = await lockChain(tx, ctx.tenantId, chain);
      if (!head) {
        await createChain(tx, ctx.tenantId, chain);
        head = await lockChain(tx, ctx.tenantId, chain);
      }
      if (!head) throw new Error('The chain was not created');
      active(head);
      if (own.kind === 'LOCAL_SERVER' && head.head_sequence_no > 0n) {
        const last = await tx.iscaChainEntry.findFirst({
          where: { chainId: head.id, sequenceNo: head.head_sequence_no },
          select: { occurredAt: true },
        });
        if (last && last.occurredAt.getTime() > ctx.now.getTime() + CLOCK_TOLERANCE_MS) {
          throw new AppError('audit.clock_behind', {
            params: { lastRecordAt: last.occurredAt.toISOString() },
          });
        }
      }
      return scopeOf(ctx, head);
    },

    async append(tx, v, record) {
      const head = await headOf(tx, v);
      const entry = nextEntry(
        {
          chainId: head.id,
          sequenceNo: head.head_sequence_no.toString(),
          recordHash: head.head_hash,
        },
        {
          recordType: record.type.toLowerCase(),
          recordId: record.id,
          occurredAt: v.now.toISOString(),
          payload: record.payload,
        },
      );
      return store(tx, v, entry, {
        type: record.type,
        documentNumber: record.documentNumber,
        occurredAt: v.now,
        signature: null,
      });
    },

    async importEntry(tx, device, link) {
      const head = await headOf(tx, device);
      const broken = (reason: string) =>
        new AppError('audit.link_broken', { params: { reason, sequenceNo: link.sequenceNo } });
      if (BigInt(link.sequenceNo) !== head.head_sequence_no + 1n) throw broken('SEQ_GAP');
      if (link.prevHash !== head.head_hash) throw broken('PREV_MISMATCH');
      if (link.payloadHash !== sha256Hex(link.canonicalText)) throw broken('PAYLOAD_MISMATCH');
      if (link.recordHash !== recordHash({ ...link, chainId: head.id })) {
        throw broken('RECORD_MISMATCH');
      }
      return store(tx, device, link, {
        type: link.recordType.toUpperCase() as $Enums.ChainRecordType,
        documentNumber: link.documentNumber,
        occurredAt: new Date(link.occurredAt),
        signature: link.signature,
      });
    },

    async openDeviceChain(tx, ctx, nodeId) {
      const chain = { dossierId: ctx.dossierId, nodeId };
      await createChain(tx, ctx.tenantId, chain);
      const head = await lockChain(tx, ctx.tenantId, chain);
      if (!head) throw new Error('The chain was not created');
      return { chainId: head.id, genesisHash: head.genesis_hash };
    },

    async deviceScope(tx, ctx, nodeId, occurredAt) {
      const head = await lockChain(tx, ctx.tenantId, { dossierId: ctx.dossierId, nodeId });
      if (!head) throw new AppError('fiscal.node_missing');
      return {
        ...scopeOf(ctx, active(head)),
        now: occurredAt,
        fiscalDate: fiscalDateOf(occurredAt),
      };
    },

    async closeChain(tx, ctx, nodeId) {
      const head = await lockChain(tx, ctx.tenantId, { dossierId: ctx.dossierId, nodeId });
      if (!head) return null;
      if (head.status !== 'CLOSED') {
        await tx.iscaChain.updateMany({
          where: { id: head.id },
          data: { status: 'CLOSED', closedAt: ctx.now },
        });
      }
      return { chainId: head.id, sequenceNo: head.head_sequence_no, recordHash: head.head_hash };
    },

    async position(tx, v, before) {
      const last = await tx.iscaChainEntry.findFirst({
        where: { chainId: v.chainId, ...(before ? { occurredAt: { lt: before } } : {}) },
        orderBy: { sequenceNo: 'desc' },
        select: { sequenceNo: true },
      });
      return last?.sequenceNo ?? 0n;
    },
  };
}
