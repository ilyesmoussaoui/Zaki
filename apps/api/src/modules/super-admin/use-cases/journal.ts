import type { platform } from '@zaki/contracts';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../../platform/kernel/index.js';
import type { Deps } from '../ports.js';

type Query = z.output<typeof platform.platformAudit.list.query>;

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
