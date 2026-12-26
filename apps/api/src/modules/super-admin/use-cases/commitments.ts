import type { FileAnswer, platform } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import {
  commitmentFileName,
  detectType,
  newStorageKey,
  readStored,
  sha256Of,
} from '../../../platform/storage/index.js';
import { fromDbDate, toDbDate } from '../domain/calendar.js';
import type { Deps } from '../ports.js';
import { lockTenant } from '../repository/tenants.js';
import { invalidField, unitOfWork } from '../unit-of-work.js';

type Commitments = typeof platform.publisherCommitments;

export async function listCommitments(
  deps: Deps,
  tenantId: string,
): Promise<z.input<Commitments['list']['response']>> {
  const rows = await deps.db.withPlatform((tx) =>
    tx.publisherCommitment.findMany({
      where: { tenantId },
      include: { issuedBy: { select: { fullName: true } } },
      orderBy: [{ issuedOn: 'desc' }, { id: 'desc' }],
    }),
  );
  return {
    currentVersion: deps.config.version,
    items: rows.map((row) => ({
      id: row.id,
      appVersion: row.appVersion,
      issuedOn: fromDbDate(row.issuedOn),
      issuedBy: row.issuedBy?.fullName ?? null,
      sha256: row.documentSha256,
    })),
  };
}

/**
 * Keeps the signed document and issues it. Its wording comes from the publisher, never from us.
 * The row is append-only, so everything is checked before anything is written.
 */
export async function issueCommitment(
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  { appVersion, issuedOn }: z.output<Commitments['issue']['query']>,
  document: Uint8Array,
): Promise<z.input<Commitments['issue']['response']>> {
  if (detectType(document, '') !== 'application/pdf') throw invalidField('', 'file_type');
  if (issuedOn > ctx.fiscalDate) throw invalidField('issuedOn', 'in_future');
  // The disk is written before the transaction, which must not wait for it. If the transaction
  // fails, the file belongs to nobody and the job `files.delete-unregistered` removes it.
  const storageKey = newStorageKey(tenantId, ctx.now);
  const sha256 = sha256Of(document);
  await deps.store.put(storageKey, document);
  return unitOfWork(deps, async (tx) => {
    await lockTenant(tx, tenantId);
    if (await tx.publisherCommitment.findFirst({ where: { tenantId, appVersion } }))
      throw new AppError('resource.already_exists', { params: { field: 'appVersion' } });
    const row = await tx.publisherCommitment.create({
      data: {
        tenantId,
        appVersion,
        documentStorageKey: storageKey,
        documentSha256: sha256,
        issuedOn: toDbDate(issuedOn),
        issuedById: ctx.identity.platformUserId,
      },
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId,
      action: 'super-admin.commitment.issued',
      entityType: 'publisher_commitment',
      entityId: row.id,
      after: { appVersion, issuedOn, sha256 },
    });
    return { id: row.id, appVersion, issuedOn };
  });
}

export async function readCommitment(
  deps: Deps,
  tenantId: string,
  id: string,
): Promise<FileAnswer> {
  const row = await deps.db.withPlatform((tx) =>
    tx.publisherCommitment.findFirst({ where: { tenantId, id } }),
  );
  if (!row) throw new AppError('resource.not_found');
  return {
    name: commitmentFileName(row.appVersion),
    mimeType: 'application/pdf',
    bytes: await readStored(deps.store, row.documentStorageKey, row.documentSha256),
  };
}
