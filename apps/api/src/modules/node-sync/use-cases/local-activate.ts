import { nodes } from '@zaki/contracts';
import { sha256Hex } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { AppError, fiscalDateOf, type DossierContext } from '../../../platform/kernel/index.js';
import type { TenantTx } from '../../../platform/database/index.js';
import { cloudLink } from '../cloud-link.js';
import { batchHash, enrolmentText, firstPrevHash } from '../domain/batch.js';
import { readBundle, type Bundle } from '../domain/bundle.js';
import { openPackage, parsePage, type Page } from '../domain/package-file.js';
import { signText, type NodeKey } from '../node-folder.js';
import type { ServerIdentity, SetupDeps, TakeOver } from '../ports.js';
import {
  databaseId,
  applyVendorRows,
  defectsOf,
  loadRows,
  ownPosition,
  startPosition,
  type Position,
} from '../repository.js';

export type Step = z.output<typeof nodes.activationStep>;
export interface Progress {
  step(name: Step): void;
  rows(count: number): void;
}
const invalidFile = (reason: string) => new AppError('node.file_invalid', { params: { reason } });
const LONG = { timeoutMs: 10 * 60_000 };

export async function enrolmentRequest(
  deps: SetupDeps,
  code: string,
): Promise<{ request: nodes.Enrolment; key: NodeKey }> {
  const key = await deps.folder.nextKey();
  const { publicKey } = key;
  const { version } = deps;
  const proof = signText(key, enrolmentText({ code, publicKey, version }));
  return { request: { code, publicKey, version, proof }, key };
}

export async function activateOnline(
  deps: SetupDeps,
  code: string,
  now: Date,
  progress: Progress,
): Promise<void> {
  progress.step('SIGN_IN');
  const { request, key } = await enrolmentRequest(deps, code);
  const answer = await cloudLink(deps).call(nodes.serverLink.enroll, { body: request }, now);
  const bundle = await readBundle(deps.keys, answer.bundle);
  if (!bundle) throw invalidFile('signature');
  const link = cloudLink({ ...deps, identity: identityOf(bundle, key) });
  await activate(deps, { bundle, key, now, progress }, async function* () {
    for (let after: string | null = null; ;) {
      const query: Record<string, string> = after === null ? {} : { after };
      const { page, next }: { page: string | null; next: string | null } = await link.call(
        nodes.serverLink.records,
        { query },
        new Date(),
      );
      const parsed = page === null ? null : parsePage(page);
      if (!parsed) return;
      yield parsed;
      after = next;
    }
  });
}

export async function activateFromFile(
  deps: SetupDeps,
  file: Uint8Array,
  now: Date,
  progress: Progress,
): Promise<void> {
  progress.step('SIGN_IN');
  const content = await openPackage(deps.keys, file);
  if (!content) throw invalidFile('damaged');
  const key = await deps.folder.nextKey();
  await activate(deps, { bundle: content.bundle, key, now, progress }, () => content.pages());
}

const identityOf = (bundle: Bundle, key: NodeKey): ServerIdentity => {
  if (bundle.publicKey !== key.publicKey) throw invalidFile('other_server');
  return { tenantId: bundle.tenantId, nodeId: bundle.nodeId, ...key };
};

/** Every step can be repeated, so an activation that stopped half-way is simply started again. */
async function activate(
  deps: SetupDeps,
  given: { bundle: Bundle; key: NodeKey; now: Date; progress: Progress },
  pages: () => AsyncIterable<Page>,
): Promise<void> {
  const { db, folder } = deps;
  const { bundle, now, progress } = given;
  const { tenantId, previous } = bundle;
  const identity = identityOf(bundle, given.key);
  const { entitlements, takeOver } = deps.forServer(identity);
  const restored = await db.withPlatform((tx) => ownPosition(tx));
  // Before anything is written: a wrong backup is left exactly as it is.
  const unsent = restored && (await unsentBatches(deps, restored, bundle));

  progress.step('COMPANY');
  await db.withPlatform(async (tx) => {
    await db.setTenant(tx, tenantId);
    await applyVendorRows(tx, tenantId, bundle);
  }, LONG);

  if (!restored) {
    progress.step('RECORDS');
    for await (const page of pages()) {
      const count = await db.withPlatform(async (tx) => {
        await db.setTenant(tx, tenantId);
        return loadRows(tx, tenantId, page.table, page.rows);
      }, LONG);
      progress.rows(count);
    }
    progress.step('CHECK');
    const defects = await db.withTenant({ tenantId }, (tx) => defectsOf(tx, tenantId), LONG);
    if (defects.length > 0) throw invalidFile(defects.slice(0, 5).join(', '));
  }

  await entitlements.installLicense(bundle.license, now);
  await db.withTenant(
    { tenantId },
    async (tx) => {
      await startAs(tx, identity, unsent ?? [], bundle.hash, now);
      if (!restored) {
        // Their content comes later, one by one, while people already work.
        await tx.$executeRaw`
          INSERT INTO replication_files (tenant_id, file_id)
          SELECT tenant_id, id FROM stored_files WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL
          ON CONFLICT DO NOTHING`;
      }
      if (previous) {
        const reason = previous.kind === 'CLOUD' ? 'MOVED' : 'RESTORED';
        await continueCompanies(tx, takeOver, tenantId, { nodeId: previous.nodeId, reason }, now);
      }
    },
    LONG,
  );
  await folder.adoptNextKey(await db.withPlatform(databaseId));
  progress.step('DONE');
}

/**
 * Compares a restored backup with what the cloud has. The batches that only the backup holds are
 * returned: they are the work done without internet before the loss.
 */
async function unsentBatches(
  { db }: SetupDeps,
  backup: Position,
  { tenantId, previous }: Bundle,
): Promise<string[]> {
  if (backup.tenantId !== tenantId) throw new AppError('node.backup_diverged');
  // The backup is of a server that had already been replaced, or of the cloud itself.
  if (previous?.nodeId !== backup.nodeId || previous.hash === null) {
    throw new AppError('node.backup_behind_cloud');
  }
  const cloudSeq = BigInt(previous.seq);
  if (cloudSeq > backup.seq) throw new AppError('node.backup_behind_cloud');
  return db.withTenant({ tenantId }, async (tx) => {
    const batches = await tx.replicationBatch.findMany({
      where: { tenantId, nodeId: backup.nodeId, nodeSeq: { gte: cloudSeq } },
      orderBy: { nodeSeq: 'asc' },
      select: { nodeSeq: true, batchHash: true, payload: true },
    });
    const same =
      cloudSeq === 0n
        ? previous.hash === firstPrevHash(tenantId, backup.nodeId)
        : batches.find((b) => b.nodeSeq === cloudSeq)?.batchHash === previous.hash;
    if (!same) throw new AppError('node.backup_diverged');
    return batches
      .filter((batch) => batch.nodeSeq > cloudSeq)
      .map((batch) => {
        if (batch.payload === null) throw new AppError('node.backup_diverged');
        return batch.payload;
      });
  });
}

/** Makes this server the one that writes. Unsent work is signed again, by the new key. */
async function startAs(
  tx: TenantTx,
  identity: ServerIdentity,
  unsent: readonly string[],
  bundleHash: string,
  now: Date,
): Promise<void> {
  const { tenantId, nodeId } = identity;
  let [seq, hash] = [0n, firstPrevHash(tenantId, nodeId)];
  await tx.replicationBatch.updateMany({
    where: { tenantId, nodeId: { not: nodeId }, payload: { not: null } },
    data: { payload: null, acknowledgedAt: now },
  });
  for (const payload of unsent) {
    ({ seq, hash } = await saveBatch(tx, identity, { payload, prev: { seq, hash }, now }));
  }
  await startPosition(tx, { mode: 'SOURCE', tenantId, nodeId, seq, hash, bundleHash, now });
}

export async function saveBatch(
  tx: TenantTx,
  identity: ServerIdentity,
  batch: { payload: string; prev: { seq: bigint; hash: string }; now: Date; changes?: number },
): Promise<{ seq: bigint; hash: string }> {
  const { tenantId, nodeId } = identity;
  const { payload, prev, now } = batch;
  const header = {
    tenantId,
    nodeId,
    seq: prev.seq + 1n,
    prevHash: prev.hash,
    sealedAt: now.toISOString(),
    payloadHash: sha256Hex(payload),
  };
  const hash = batchHash(header);
  const changeCount = batch.changes ?? (await countOf(tx, payload));
  await tx.replicationBatch.create({
    data: {
      tenantId,
      nodeId,
      nodeSeq: header.seq,
      payload,
      payloadHash: header.payloadHash,
      prevHash: header.prevHash,
      batchHash: hash,
      signature: signText(identity, hash),
      changeCount,
      sealedAt: now,
    },
  });
  return { seq: header.seq, hash };
}

async function countOf(tx: TenantTx, payload: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ n: number }[]>`
    SELECT jsonb_array_length(${payload}::jsonb) AS n`;
  return row?.n ?? 0;
}

/** Closes the old machine's series and chain in each company, and opens this server's own. */
async function continueCompanies(
  tx: TenantTx,
  takeOver: TakeOver,
  tenantId: string,
  from: { nodeId: string; reason: 'RESTORED' | 'MOVED' },
  now: Date,
): Promise<void> {
  const owner = await tx.user.findFirst({
    where: { tenantId, isTenantOwner: true },
    orderBy: { id: 'asc' },
  });
  // A company without an owner has never worked, so there is nothing to continue.
  if (!owner) return;
  const dossiers = await tx.dossier.findMany({ where: { tenantId }, orderBy: { id: 'asc' } });
  for (const dossier of dossiers) {
    const ctx: Omit<DossierContext, 'entitlements'> = {
      tenantId,
      dossierId: dossier.id,
      userId: owner.id,
      requestId: 'activation',
      now,
      fiscalDate: fiscalDateOf(now),
    };
    await takeOver(tx, ctx, from);
  }
}
