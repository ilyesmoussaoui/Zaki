import type { nodes } from '@zaki/contracts';
import { verifySignature } from '@zaki/sync-protocol';
import type { PlatformTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import { codeHash } from '../domain/activation-code.js';
import { enrolmentText, firstPrevHash } from '../domain/batch.js';
import type { Bundle } from '../domain/bundle.js';
import type { CloudDeps } from '../ports.js';
import { lockPosition, startPosition } from '../repository.js';
import { currentBundle } from './cloud-bundle.js';

const DAY_MS = 86_400_000;

/**
 * Trades a one-time code and a public key for the server's first bundle. From this commit on, the
 * customer's work belongs to that server, and the database refuses to change it here. The same
 * server may ask again until the code ends, because the answer can be lost on the way.
 */
export async function enrol(
  deps: CloudDeps,
  request: nodes.Enrolment,
  now: Date,
): Promise<{ bundle: Bundle; token: string }> {
  const { code, publicKey, version, proof } = request;
  const refused = () => new AppError('node.code_invalid');
  if (!(await verifySignature(enrolmentText({ code, publicKey, version }), proof, publicKey))) {
    throw refused();
  }
  const bundle = await deps.db.withPlatform(
    async (tx) => {
      await tx.$queryRaw`
        SELECT 1 AS locked FROM node_enrollments WHERE code_hash = ${codeHash(code)} FOR NO KEY UPDATE`;
      const enrolment = await tx.nodeEnrollment.findUnique({ where: { codeHash: codeHash(code) } });
      if (!enrolment || enrolment.cancelledAt || enrolment.expiresAt <= now) throw refused();
      const { tenantId, nodeId } = enrolment;
      await deps.db.setTenant(tx, tenantId);
      if (enrolment.usedAt) {
        const node = await tx.syncNode.findUniqueOrThrow({
          where: { tenantId_id: { tenantId, id: nodeId } },
        });
        if (node.publicKey !== publicKey || node.status !== 'ACTIVE') throw refused();
      } else {
        await moveCustomer(deps, tx, { tenantId, nodeId, publicKey, version, enrolment, now });
      }
      return currentBundle(deps, tx, { tenantId, nodeId, now });
    },
    { timeoutMs: 60_000 },
  );
  return { bundle, token: await deps.signer.bundle(bundle) };
}

async function moveCustomer(
  deps: CloudDeps,
  tx: PlatformTx,
  to: {
    readonly tenantId: string;
    readonly nodeId: string;
    readonly publicKey: string;
    readonly version: string;
    readonly now: Date;
    readonly enrolment: {
      readonly id: string;
      readonly licenseDays: number;
      readonly graceDays: number;
      readonly createdById: string;
    };
  },
): Promise<void> {
  const { tenantId, nodeId, now, enrolment } = to;
  await tx.$queryRaw`SELECT 1 AS locked FROM tenants WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
  const before = await lockPosition(tx, tenantId);
  const old = await tx.syncNode.findFirst({
    where: {
      tenantId,
      kind: { in: ['CLOUD', 'LOCAL_SERVER'] },
      status: { in: ['ACTIVE', 'QUARANTINED'] },
    },
  });
  if (old) {
    await tx.syncNode.update({
      where: { tenantId_id: { tenantId, id: old.id } },
      data: { status: 'RETIRED', retiredAt: now },
    });
  }
  await tx.syncNode.update({
    where: { tenantId_id: { tenantId, id: nodeId } },
    data: {
      status: 'ACTIVE',
      publicKey: to.publicKey,
      appVersion: to.version,
      lastSeenAt: now,
    },
  });
  await tx.dossier.updateMany({ where: { tenantId }, data: { homeNodeId: nodeId } });
  await tx.tenant.update({ where: { id: tenantId }, data: { deploymentMode: 'HYBRID_LOCAL' } });
  await startPosition(tx, {
    mode: 'REPLICA',
    tenantId,
    nodeId,
    seq: 0n,
    hash: firstPrevHash(tenantId, nodeId),
    bundleHash: null,
    now,
  });
  await tx.nodeEnrollment.update({
    where: { id: enrolment.id },
    data: {
      usedAt: now,
      replacesNodeId: old?.id ?? null,
      replacedSeq: before?.seq ?? null,
      replacedHash: before?.hash ?? null,
    },
  });
  await deps.entitlements.issueLicense(tx, {
    tenantId,
    nodeId,
    expiresAt: new Date(now.getTime() + enrolment.licenseDays * DAY_MS),
    graceDays: enrolment.graceDays,
    issuedById: enrolment.createdById,
    now,
  });
}
