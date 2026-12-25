import { sha256Hex } from '@zaki/fiscal-engine';
import type { PlatformTx } from '../../../platform/database/index.js';
import type { Bundle } from '../domain/bundle.js';
import type { CloudDeps } from '../ports.js';
import { readVendorRows } from '../repository.js';

/**
 * What the vendor currently gives to a server. The licence renews itself here when half of its
 * life has passed. `app.tenant_id` must be set.
 */
export async function currentBundle(
  deps: CloudDeps,
  tx: PlatformTx,
  server: { readonly tenantId: string; readonly nodeId: string; readonly now: Date },
): Promise<Bundle> {
  const { tenantId, nodeId, now } = server;
  const node = await tx.syncNode.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: nodeId } },
  });
  const { token } = await deps.entitlements.refreshLicense(tx, { tenantId, nodeId, now });
  const { rows, basis, rulesets } = await readVendorRows(tx, tenantId);
  const enrolment = await tx.nodeEnrollment.findFirst({
    where: { tenantId, nodeId, usedAt: { not: null } },
  });
  const old =
    enrolment?.replacesNodeId &&
    (await tx.syncNode.findUnique({
      where: { tenantId_id: { tenantId, id: enrolment.replacesNodeId } },
    }));
  return {
    tenantId,
    nodeId,
    publicKey: node.publicKey,
    issuedAt: now.toISOString(),
    hash: sha256Hex([token, basis, ...rulesets].join('\n')),
    license: token,
    rows,
    rulesets,
    previous: old
      ? {
          nodeId: old.id,
          kind: old.kind === 'LOCAL_SERVER' ? 'LOCAL_SERVER' : 'CLOUD',
          seq: (enrolment.replacedSeq ?? 0n).toString(),
          hash: enrolment.replacedHash,
        }
      : null,
  };
}
