import { nodes, type nodes as N } from '@zaki/contracts';
import { statfs } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { AppError } from '../../../platform/kernel/index.js';
import type { CloudLink } from '../cloud-link.js';
import { readBundle } from '../domain/bundle.js';
import { openPackage } from '../domain/package-file.js';
import type { ActiveDeps } from '../ports.js';
import {
  applyVendorRows,
  databaseBytes,
  lockPosition,
  movePosition,
  sealChanges,
  waiting,
} from '../repository.js';
import { saveBatch } from './local-activate.js';

const zip = promisify(gzip);
/** Changes per batch: small enough to be applied within seconds. */
const BATCH_CHANGES = 2000;
/** A quiet server still shows itself this often. */
const CONTACT_EVERY_MS = 60_000;
/** After a failure, wait longer each time, up to this. */
const RETRY_MAX_MS = 5 * 60_000;
/** One run stops here, so that new changes are sealed in between. */
const RUN_MS = 60_000;

type Problem = NonNullable<N.ServerReport['problem']>;

/** Signs what has been recorded since the last time. Works without the cloud. */
export async function seal(deps: ActiveDeps, now: Date): Promise<number> {
  const { db, identity, folder } = deps;
  const { tenantId, nodeId } = identity;
  let sealed = 0;
  for (;;) {
    const moved = await db.withTenant({ tenantId }, async (tx) => {
      const prev = await lockPosition(tx, tenantId);
      if (prev?.nodeId !== nodeId) throw new Error('This server no longer writes for its customer');
      const found = await sealChanges(tx, tenantId, BATCH_CHANGES);
      if (!found) return null;
      const next = await saveBatch(tx, identity, { ...found, prev, now });
      await movePosition(tx, tenantId, next);
      return next;
    });
    if (!moved) return sealed;
    await folder.savePosition(nodeId, moved.seq);
    sealed += 1;
  }
}

export async function reportOf(deps: ActiveDeps, problem: Problem | null) {
  const { db, identity, storagePath, folder, version } = deps;
  const { tenantId } = identity;
  const { left, size } = await db.withTenant({ tenantId }, async (tx) => ({
    left: await waiting(tx, tenantId),
    size: await databaseBytes(tx),
  }));
  const disk = await statfs(storagePath).catch(() => null);
  const backup = await folder.backup();
  return {
    version,
    waitingChanges: left.changes,
    waitingFiles: left.files,
    diskFreeBytes: disk && disk.bavail * disk.bsize,
    databaseBytes: size,
    backup: {
      at: backup?.at ?? null,
      sizeBytes: backup?.sizeBytes ?? null,
      failed: Boolean(backup?.failedAt),
    },
    problem,
  } satisfies N.ServerReport;
}

/** Installs what the vendor changed, from the internet or a USB key. */
export async function installBundle(deps: ActiveDeps, token: string, now: Date) {
  const { db, identity } = deps;
  const { tenantId } = identity;
  const bundle = await readBundle(deps.keys, token);
  if (bundle?.publicKey !== identity.publicKey) {
    throw new AppError('node.file_invalid', {
      params: { reason: bundle ? 'other_server' : 'signature' },
    });
  }
  const status = await deps.entitlements.installLicense(bundle.license, now);
  await db.withPlatform(
    async (tx) => {
      await db.setTenant(tx, tenantId);
      const companies = { where: { tenantId }, select: { id: true } };
      const known = new Set((await tx.dossier.findMany(companies)).map((row) => row.id));
      await applyVendorRows(tx, tenantId, bundle);
      for (const { id } of await tx.dossier.findMany(companies)) {
        if (!known.has(id)) await deps.provisionCompany(tx, { tenantId, dossierId: id, now });
      }
      await tx.replicationTenant.update({
        where: { tenantId },
        data: { bundleHash: bundle.hash },
      });
    },
    { timeoutMs: 60_000 },
  );
  return status;
}

export async function importUpdate(deps: ActiveDeps, file: Uint8Array, now: Date) {
  const content = await openPackage(deps.keys, file);
  if (!content) throw new AppError('node.file_invalid', { params: { reason: 'damaged' } });
  const { expiresAt, graceEndsAt } = await installBundle(deps, content.token, now);
  return { license: expiresAt && graceEndsAt ? { expiresAt, graceEndsAt } : null };
}

/** The conversation with the cloud. Keeps its rhythm in memory: a restart simply calls again. */
export function createSync(deps: ActiveDeps, link: CloudLink) {
  const { db, identity } = deps;
  const { tenantId, nodeId } = identity;
  let nextContact = 0;
  let failures = 0;
  let problem: Problem | null = null;
  /** Commitments that are here, or that the cloud no longer has. */
  const settled = new Set<string>();

  const note = (data: { problem: Problem | null; contactAt?: Date }) =>
    db.withTenant({ tenantId }, async (tx) => {
      await tx.replicationTenant.update({
        where: { tenantId },
        data: {
          report: { problem: data.problem },
          ...(data.contactAt ? { lastContactAt: data.contactAt } : {}),
        },
      });
    });

  async function sendBatches(received: bigint, startedAt: number): Promise<void> {
    await db.withTenant({ tenantId }, (tx) =>
      tx.replicationBatch.updateMany({
        where: { tenantId, nodeId, nodeSeq: { lte: received }, acknowledgedAt: null },
        data: { acknowledgedAt: new Date(), payload: null },
      }),
    );
    for (let seq = received + 1n; Date.now() - startedAt < RUN_MS; seq += 1n) {
      const batch = await db.withTenant({ tenantId }, (tx) =>
        tx.replicationBatch.findUnique({
          where: { tenantId_nodeId_nodeSeq: { tenantId, nodeId, nodeSeq: seq } },
        }),
      );
      if (!batch) return;
      if (batch.payload === null) throw new AppError('node.diverged');
      await link.call(
        nodes.serverLink.sendBatch,
        {
          body: {
            seq: seq.toString(),
            prevHash: batch.prevHash,
            sealedAt: batch.sealedAt.toISOString(),
            payloadHash: batch.payloadHash,
            hash: batch.batchHash,
            signature: batch.signature,
            payload: (await zip(batch.payload)).toString('base64'),
          },
        },
        new Date(),
      );
      await db.withTenant({ tenantId }, (tx) =>
        tx.replicationBatch.update({
          where: { tenantId_nodeId_nodeSeq: { tenantId, nodeId, nodeSeq: seq } },
          data: { acknowledgedAt: new Date(), payload: null },
        }),
      );
    }
  }

  async function sendFiles(wanted: readonly string[], startedAt: number): Promise<void> {
    for (const id of wanted) {
      if (Date.now() - startedAt > RUN_MS) return;
      const file = await db.withTenant({ tenantId }, (tx) =>
        tx.storedFile.findFirst({ where: { tenantId, id } }),
      );
      const bytes = file && (await deps.store.get(file.storageKey));
      // Not here either: it is one of those this server still receives from the cloud.
      if (!bytes) continue;
      const body = { content: bytes.toString('base64') };
      await link.call(nodes.serverLink.sendFile, { id, body }, new Date());
    }
  }

  /** After a move or a restore: the files of the past, which only the cloud has. */
  async function fetchFiles(startedAt: number): Promise<void> {
    while (Date.now() - startedAt < RUN_MS) {
      const next = await db.withTenant({ tenantId }, (tx) =>
        tx.replicationFile.findFirst({ where: { tenantId }, include: { file: true } }),
      );
      if (!next) return;
      const { file } = next;
      if (!(await deps.store.get(file.storageKey))) {
        const answer = await link
          .call(nodes.serverLink.readFile, { id: file.id }, new Date())
          .catch((error: unknown) => {
            // Lost in the cloud as well. The record keeps its hash; asking again changes nothing.
            if (error instanceof AppError && error.code === 'resource.not_found') return null;
            throw error;
          });
        if (answer) await deps.store.put(file.storageKey, Buffer.from(answer.content, 'base64'));
      }
      await db.withTenant({ tenantId }, (tx) =>
        tx.replicationFile.deleteMany({ where: { tenantId, fileId: file.id } }),
      );
    }
  }

  /** The publisher's signed commitments. Their rows arrive in the bundle, without the document. */
  async function fetchCommitments(): Promise<void> {
    const rows = await db.withTenant({ tenantId }, (tx) =>
      tx.publisherCommitment.findMany({ where: { tenantId } }),
    );
    for (const row of rows) {
      if (settled.has(row.id)) continue;
      if (!(await deps.store.get(row.documentStorageKey))) {
        const answer = await link
          .call(nodes.serverLink.readFile, { id: row.id }, new Date())
          .catch((error: unknown) => {
            // Lost in the cloud. Asked again when this server restarts.
            if (error instanceof AppError && error.code === 'resource.not_found') return null;
            throw error;
          });
        if (answer) {
          await deps.store.put(row.documentStorageKey, Buffer.from(answer.content, 'base64'));
        }
      }
      settled.add(row.id);
    }
  }

  /**
   * Another server has taken this one's place. From here on the audit module refuses every
   * validation, because two machines must never continue the same books.
   */
  const stopWriting = () =>
    db.withPlatform(async (tx) => {
      await db.setTenant(tx, tenantId);
      await tx.syncNode.update({
        where: { tenantId_id: { tenantId, id: nodeId } },
        data: { status: 'RETIRED', retiredAt: new Date() },
      });
    });

  return {
    async run(now: Date): Promise<void> {
      const sealed = await seal(deps, now);
      // New work goes at once, unless the cloud did not answer a moment ago.
      const isDue = now.getTime() >= nextContact || (sealed > 0 && failures === 0);
      if (!isDue || deps.cloudUrl === null) return;
      const startedAt = Date.now();
      try {
        const { bundleHash } = await db.withTenant({ tenantId }, (tx) =>
          tx.replicationTenant.findUniqueOrThrow({ where: { tenantId } }),
        );
        const report = await reportOf(deps, problem);
        const answer = await link.call(
          nodes.serverLink.exchange,
          { body: { bundleHash, report } },
          now,
        );
        await note({ problem, contactAt: now });
        if (answer.bundle) await installBundle(deps, answer.bundle, now);
        await sendBatches(BigInt(answer.received.seq), startedAt);
        await sendFiles(answer.wantedFiles, startedAt);
        await fetchFiles(startedAt);
        await fetchCommitments();
        failures = 0;
        if (problem) await note({ problem: null });
        problem = null;
        nextContact = now.getTime() + CONTACT_EVERY_MS;
      } catch (error) {
        failures += 1;
        nextContact = now.getTime() + Math.min(5_000 * 2 ** failures, RETRY_MAX_MS);
        if (!(error instanceof AppError)) throw error;
        // Having no internet is a normal day. Anything else needs somebody to act.
        if (error.code === 'node.cloud_unreachable') return;
        if (error.code === 'device.revoked') await stopWriting();
        const detail = error.details.params?.detail;
        problem = { code: error.code, detail: detail === undefined ? null : String(detail) };
        await note({ problem });
        throw error;
      }
    },
  };
}
