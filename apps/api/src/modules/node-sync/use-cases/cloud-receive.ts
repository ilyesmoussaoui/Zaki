import type { nodes } from '@zaki/contracts';
import { sha256Hex } from '@zaki/fiscal-engine';
import { verifySignature } from '@zaki/sync-protocol';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { z } from 'zod';
import { sqlErrorOf, type TenantTx } from '../../../platform/database/index.js';
import { AppError, type DeviceContext } from '../../../platform/kernel/index.js';
import { batchHash } from '../domain/batch.js';
import type { CloudDeps } from '../ports.js';
import { applyChanges, lockPosition, movePosition, type Position } from '../repository.js';
import { currentBundle } from './cloud-bundle.js';

const unzip = promisify(gunzip);
const PAYLOAD_MAX_BYTES = 256 * 1024 * 1024;
const FILES_PER_CONTACT = 20;

type Batch = z.output<typeof nodes.serverLink.sendBatch.body>;

const received = (position: Pick<Position, 'seq' | 'hash'>) => ({
  received: { seq: position.seq.toString(), hash: position.hash },
});

/** Only the server that writes for this customer now. An older one is already retired. */
async function ownPosition(tx: TenantTx, ctx: DeviceContext): Promise<Position> {
  const position = await lockPosition(tx, ctx.tenantId);
  if (position?.nodeId !== ctx.device.nodeId) throw new AppError('resource.not_found');
  return position;
}

/**
 * Applies one batch in one transaction, with the rights of the application: row-level security
 * and every fiscal trigger check the content again. If anything is refused, nothing is kept.
 */
export async function receiveBatch(deps: CloudDeps, ctx: DeviceContext, batch: Batch) {
  const { tenantId, device } = ctx;
  const { nodeId } = device;
  const seq = BigInt(batch.seq);
  const hash = batchHash({ ...batch, tenantId, nodeId, seq });
  const node = await deps.db.withTenant({ tenantId }, (tx) =>
    tx.syncNode.findUniqueOrThrow({ where: { tenantId_id: { tenantId, id: nodeId } } }),
  );
  const payload = await textOf(batch.payload);
  if (
    hash !== batch.hash ||
    sha256Hex(payload) !== batch.payloadHash ||
    !(await verifySignature(hash, batch.signature, node.publicKey))
  ) {
    throw new AppError('request.invalid', { fields: [{ path: 'signature', code: 'signature' }] });
  }

  return deps.db
    .withTenant(
      { tenantId },
      async (tx) => {
        const last = await ownPosition(tx, ctx);
        if (seq <= last.seq) {
          const known = await tx.replicationBatch.findUnique({
            where: { tenantId_nodeId_nodeSeq: { tenantId, nodeId, nodeSeq: seq } },
          });
          if (known?.batchHash !== hash) throw new AppError('node.diverged');
          return received(last);
        }
        if (seq !== last.seq + 1n) {
          throw new AppError('node.batch_out_of_order', {
            params: { expected: (last.seq + 1n).toString() },
          });
        }
        if (batch.prevHash !== last.hash) throw new AppError('node.diverged');
        const changeCount = await applyChanges(tx, tenantId, payload);
        await tx.replicationBatch.create({
          data: {
            tenantId,
            nodeId,
            nodeSeq: seq,
            // The rows themselves are here now. The hash stays as proof of what arrived.
            payload: null,
            payloadHash: batch.payloadHash,
            prevHash: batch.prevHash,
            batchHash: hash,
            signature: batch.signature,
            changeCount,
            sealedAt: new Date(batch.sealedAt),
            acknowledgedAt: ctx.now,
          },
        });
        await movePosition(tx, tenantId, { seq, hash });
        await tx.syncNode.update({
          where: { tenantId_id: { tenantId, id: nodeId } },
          data: { lastSyncAt: ctx.now, lastSeenAt: ctx.now },
        });
        return received({ seq, hash });
      },
      { timeoutMs: 10 * 60_000 },
    )
    .catch((error: unknown) => {
      if (error instanceof AppError) throw error;
      const refusal = sqlErrorOf(error);
      // Class 08, 53 and 57: the connection or the server, not the content.
      if (!refusal || /^(08|53|57)|^40(001|P01)$/.test(refusal.code)) throw error;
      if (refusal.code === 'ZK041') throw new AppError('node.cloud_outdated');
      const detail = `${refusal.code}: ${refusal.message}`.slice(0, 1000);
      throw new AppError('node.batch_refused', { params: { detail } });
    });
}

async function textOf(payload: string): Promise<string> {
  try {
    const bytes = await unzip(Buffer.from(payload, 'base64'), {
      maxOutputLength: PAYLOAD_MAX_BYTES,
    });
    return bytes.toString('utf8');
  } catch {
    throw new AppError('request.invalid', { fields: [{ path: 'payload', code: 'gzip' }] });
  }
}

/** Every minute: keeps the server's report, and answers with what the vendor changed. */
export async function exchange(
  deps: CloudDeps,
  ctx: DeviceContext,
  body: z.output<typeof nodes.serverLink.exchange.body>,
) {
  const { tenantId, now } = ctx;
  const { nodeId } = ctx.device;
  const { position, wanted } = await deps.db.withTenant({ tenantId }, async (tx) => {
    const own = await ownPosition(tx, ctx);
    await tx.replicationTenant.update({
      where: { tenantId },
      data: { lastContactAt: now, report: body.report },
    });
    await tx.syncNode.update({
      where: { tenantId_id: { tenantId, id: nodeId } },
      data: { lastSeenAt: now, appVersion: body.report.version },
    });
    // In any order: files that the server lost must not hold up the others for ever.
    const files = await tx.$queryRaw<{ id: string }[]>`
      SELECT file_id::text AS id FROM replication_files WHERE tenant_id = ${tenantId}::uuid
       ORDER BY random() LIMIT ${FILES_PER_CONTACT}`;
    return { position: own, wanted: files.map((file) => file.id) };
  });
  const bundle = await deps.db.withPlatform(async (tx) => {
    await deps.db.setTenant(tx, tenantId);
    return currentBundle(deps, tx, { tenantId, nodeId, now });
  });
  return {
    bundle: bundle.hash === body.bundleHash ? null : await deps.signer.bundle(bundle),
    ...received(position),
    wantedFiles: wanted,
    serverTime: now.toISOString(),
  };
}

/** The content of a file whose row has already arrived. */
export async function receiveFile(
  deps: Pick<CloudDeps, 'db' | 'store'>,
  ctx: DeviceContext,
  fileId: string,
  content: string,
): Promise<null> {
  const { tenantId } = ctx;
  const bytes = Buffer.from(content, 'base64');
  const file = await deps.db.withTenant({ tenantId }, async (tx) => {
    await ownPosition(tx, ctx);
    return tx.storedFile.findFirst({ where: { tenantId, id: fileId } });
  });
  if (!file) throw new AppError('resource.not_found');
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
    throw new AppError('request.invalid', { fields: [{ path: 'content', code: 'sha256' }] });
  }
  await deps.store.put(file.storageKey, bytes);
  await deps.db.withTenant({ tenantId }, (tx) =>
    tx.replicationFile.deleteMany({ where: { tenantId, fileId } }),
  );
  return null;
}

export async function sendFileContent(
  deps: Pick<CloudDeps, 'db' | 'store'>,
  ctx: DeviceContext,
  fileId: string,
): Promise<{ content: string }> {
  const { tenantId } = ctx;
  const key = await deps.db.withTenant({ tenantId }, async (tx) => {
    const file = await tx.storedFile.findFirst({ where: { tenantId, id: fileId } });
    if (file) return file.storageKey;
    // The publisher's commitments travel the same way: their rows are in the bundle.
    const commitment = await tx.publisherCommitment.findFirst({ where: { tenantId, id: fileId } });
    return commitment?.documentStorageKey;
  });
  const bytes = key && (await deps.store.get(key));
  if (!bytes) throw new AppError('resource.not_found');
  return { content: bytes.toString('base64') };
}
