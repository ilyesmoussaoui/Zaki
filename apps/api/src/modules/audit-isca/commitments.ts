import type { api, FileAnswer, ResponseOf } from '@zaki/contracts';
import { AppError, type TenantContext } from '../../platform/kernel/index.js';
import { commitmentFileName, readStored } from '../../platform/storage/index.js';
import type { Deps } from './ports.js';

/** What the publisher signed for this customer. Only the control plane writes these rows. */
export async function listCommitments(
  deps: Deps,
  ctx: TenantContext,
): Promise<ResponseOf<typeof api.integrity.commitments>> {
  const rows = await deps.db.withTenant(ctx, (tx) =>
    tx.publisherCommitment.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: [{ issuedOn: 'desc' }, { id: 'desc' }],
    }),
  );
  return {
    items: rows.map((row) => ({
      id: row.id,
      appVersion: row.appVersion,
      issuedOn: row.issuedOn.toISOString().slice(0, 10),
    })),
  };
}

export async function readCommitment(
  deps: Deps,
  ctx: TenantContext,
  id: string,
): Promise<FileAnswer> {
  const row = await deps.db.withTenant(ctx, (tx) =>
    tx.publisherCommitment.findFirst({ where: { tenantId: ctx.tenantId, id } }),
  );
  if (!row) throw new AppError('resource.not_found');
  return {
    name: commitmentFileName(row.appVersion),
    mimeType: 'application/pdf',
    bytes: await readStored(deps.store, row.documentStorageKey, row.documentSha256),
  };
}
