import type { platform } from '@zaki/contracts';
import { z } from 'zod';
import { recordPlatformAudit } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  type PlatformContext,
} from '../../../platform/kernel/index.js';
import { toDbDate } from '../domain/calendar.js';
import type { Deps } from '../ports.js';
import { lockTenant } from '../repository/tenants.js';
import { unitOfWork } from '../unit-of-work.js';

type Query = z.output<typeof platform.platformAudit.list.query>;
type CommitmentBody = z.output<typeof platform.publisherCommitments.issue.body>;

export async function listJournal(
  deps: Deps,
  query: Query,
): Promise<z.input<typeof platform.platformAudit.list.response>> {
  const before = query.cursor && decodeCursor(z.uuid(), query.cursor);
  const rows = await deps.db.withPlatform((tx) =>
    tx.platformAuditLog.findMany({
      where: {
        ...(query.tenantId && { tenantId: query.tenantId }),
        ...(query.action && { action: { startsWith: query.action } }),
        ...(before && { id: { lt: before } }),
      },
      include: {
        platformUser: { select: { fullName: true } },
        tenant: { select: { displayName: true } },
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    }),
  );
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    items: page.map((row) => ({
      id: row.id,
      at: row.createdAt.toISOString(),
      actor: row.platformUser?.fullName ?? null,
      tenantId: row.tenantId,
      tenantName: row.tenant?.displayName ?? null,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      reason: row.reason,
      before: row.before as z.core.util.JSONType,
      after: row.after as z.core.util.JSONType,
    })),
    nextCursor: last && rows.length > query.limit ? encodeCursor(last.id) : null,
  };
}

/** Registers a signed integrity commitment. Its wording comes from the publisher, never from us. */
export async function issueCommitment(
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  body: CommitmentBody,
) {
  return unitOfWork(deps, async (tx) => {
    await lockTenant(tx, tenantId);
    const { appVersion, issuedOn } = body;
    if (await tx.publisherCommitment.findFirst({ where: { tenantId, appVersion } }))
      throw new AppError('resource.already_exists', { params: { field: 'appVersion' } });
    const row = await tx.publisherCommitment.create({
      data: {
        tenantId,
        appVersion,
        documentStorageKey: body.storageKey,
        documentSha256: body.sha256,
        issuedOn: toDbDate(issuedOn),
        issuedById: ctx.identity.platformUserId,
      },
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId,
      action: 'super-admin.commitment.issued',
      entityType: 'publisher_commitment',
      entityId: row.id,
      after: { appVersion, sha256: body.sha256 },
    });
    return { id: row.id, appVersion, issuedOn };
  });
}
