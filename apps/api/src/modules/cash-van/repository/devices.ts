import type { VanDevice } from '@zaki/contracts';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { readStopped } from '../domain/quarantine.js';

export type NodeRow = Prisma.SyncNodeGetPayload<object>;

/**
 * Holds the phone still until commit. Taken before any chain, here as everywhere in this module,
 * so that a withdrawal and a delivery of envelopes wait for each other.
 */
export async function lockNode(tx: TenantTx, tenantId: string, nodeId: string): Promise<NodeRow> {
  await tx.$queryRaw`SELECT 1 FROM sync_nodes
    WHERE tenant_id = ${tenantId}::uuid AND id = ${nodeId}::uuid FOR UPDATE`;
  return tx.syncNode.findFirstOrThrow({ where: { id: nodeId } });
}

export function presentDevice(node: NodeRow): VanDevice {
  const stopped = node.status === 'QUARANTINED' ? readStopped(node.quarantineReason) : null;
  return {
    id: node.id,
    code: node.code,
    status: node.status,
    appVersion: node.appVersion,
    lastSyncAt: node.lastSyncAt?.toISOString() ?? null,
    quarantine: stopped && { nodeSeq: String(stopped.nodeSeq), reason: stopped.reason },
  };
}
