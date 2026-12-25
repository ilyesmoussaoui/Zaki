import { deviceKind } from '@zaki/contracts';
import type { Database } from '../database/index.js';
import type { DeviceIdentity } from '../kernel/index.js';

export interface KnownDevice extends DeviceIdentity {
  /** Raw Ed25519 key, base64url. */
  readonly publicKey: string;
  readonly isRetired: boolean;
}

export interface DeviceReader {
  read(tenantId: string, nodeId: string): Promise<KnownDevice | null>;
}

/** Reads the device registry, `sync_nodes`. Never cached: a withdrawal takes effect at once. */
export const createDeviceReader = (db: Database): DeviceReader => ({
  read: (tenantId, nodeId) =>
    db.withTenant({ tenantId }, async (tx) => {
      const node = await tx.syncNode.findUnique({
        where: { tenantId_id: { tenantId, id: nodeId } },
      });
      const kind = deviceKind.safeParse(node?.kind);
      // A device that has not finished enrolling has no usable key yet.
      if (!node || !kind.success || node.status === 'PENDING') return null;
      return {
        tenantId,
        nodeId,
        kind: kind.data,
        code: node.code,
        publicKey: node.publicKey,
        isRetired: node.status === 'RETIRED',
        isQuarantined: node.status === 'QUARANTINED',
      };
    }),
});
