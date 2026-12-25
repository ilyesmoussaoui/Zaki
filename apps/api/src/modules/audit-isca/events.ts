import { chainEventPayload, type CanonicalValue } from '@zaki/fiscal-engine';
import type { Prisma } from '../../platform/database/index.js';
import type { ChainCalls } from './chain.js';
import type { AuditIsca, ChainSerializer } from './contract.js';

/** Saves a restore, a retired device or recovered paper documents, hashed like the rest. */
export const eventRecorder =
  (append: AuditIsca['append']): AuditIsca['recordEvent'] =>
  async (tx, v, { id, kind, details, reason }) => {
    const stamp = await append(tx, v, {
      type: 'CHAIN_EVENT',
      id,
      documentNumber: null,
      payload: chainEventPayload({ ...v, id, kind, details, reason }),
    });
    await tx.iscaChainEvent.create({
      data: {
        tenantId: v.tenantId,
        dossierId: v.dossierId,
        id,
        kind,
        details: details as Prisma.InputJsonValue,
        reason,
        createdById: v.userId,
        chainId: stamp.chainId,
        sequenceNo: stamp.sequenceNo,
        prevHash: stamp.prevHash,
        recordHash: stamp.recordHash,
        createdAt: stamp.occurredAt,
      },
    });
    return stamp;
  };

export const takeOver =
  (chain: ChainCalls): AuditIsca['takeOver'] =>
  async (tx, ctx, { nodeId, reason }) => {
    const ended = await chain.closeChain(tx, ctx, nodeId);
    const v = await chain.begin(tx, ctx);
    if (v.nodeId === nodeId) throw new Error('A machine cannot take over from itself');
    const [fresh] = await tx.$queryRaw<{ id: string }[]>`SELECT uuidv7()::text AS id`;
    if (!fresh) throw new Error('uuidv7() returned nothing');
    return eventRecorder(chain.append)(tx, v, {
      id: fresh.id,
      kind: reason === 'RESTORED' ? 'RESTORE' : 'NODE_RETIREMENT',
      details: {
        previous_node_id: nodeId,
        previous_chain: ended && {
          chain_id: ended.chainId,
          sequence_no: ended.sequenceNo.toString(),
          record_hash: ended.recordHash,
        },
      },
      reason,
    });
  };

export const chainEvents: ChainSerializer = {
  type: 'CHAIN_EVENT',
  async payloads(tx, ids) {
    const rows = await tx.iscaChainEvent.findMany({ where: { id: { in: [...ids] } } });
    return new Map(
      rows.map((r) => [
        r.id,
        chainEventPayload({ ...r, details: r.details as CanonicalValue, userId: r.createdById }),
      ]),
    );
  },
};
