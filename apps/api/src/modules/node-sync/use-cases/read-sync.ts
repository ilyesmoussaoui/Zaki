import type { nodes } from '@zaki/contracts';
import type { z } from 'zod';
import type { Database } from '../../../platform/database/index.js';
import { AppError, type TenantContext } from '../../../platform/kernel/index.js';
import type { NodeFolder } from '../node-folder.js';
import { waiting } from '../repository.js';

type SyncView = z.input<typeof nodes.serverSync.read.response>;
const OFFLINE_AFTER_MS = 10 * 60_000;

/** Where the synchronisation stands, on the customer's server or on the cloud's copy. */
export async function readSync(
  deps: { readonly db: Database; readonly folder: Pick<NodeFolder, 'backup'> | null },
  ctx: TenantContext,
): Promise<SyncView> {
  const { tenantId, now } = ctx;
  const { row, left } = await deps.db.withTenant(ctx, async (tx) => ({
    row: await tx.replicationTenant.findUnique({ where: { tenantId }, include: { node: true } }),
    left: await waiting(tx, tenantId),
  }));
  if (!row) throw new AppError('resource.not_found');
  const report = row.report as Partial<nodes.ServerReport> | null;
  const isServer = row.mode === 'SOURCE';
  const waitingChanges = isServer ? left.changes : (report?.waitingChanges ?? null);
  const problem = report?.problem ?? null;
  const isAway =
    !row.lastContactAt || now.getTime() - row.lastContactAt.getTime() > OFFLINE_AFTER_MS;
  const note = isServer ? await deps.folder?.backup() : null;
  return {
    side: isServer ? 'SERVER' : 'COPY',
    state: problem
      ? 'BLOCKED'
      : isAway
        ? 'OFFLINE'
        : waitingChanges || left.files
          ? 'SENDING'
          : 'UP_TO_DATE',
    server: { code: row.node.code, name: row.node.name },
    lastContactAt: row.lastContactAt?.toISOString() ?? null,
    waitingChanges,
    waitingFiles: left.files,
    problem,
    backup: isServer
      ? {
          at: note?.at ?? null,
          sizeBytes: note?.sizeBytes ?? null,
          failed: Boolean(note?.failedAt),
        }
      : (report?.backup ?? null),
  };
}
