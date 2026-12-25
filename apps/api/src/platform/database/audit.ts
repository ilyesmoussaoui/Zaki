import type { PlatformContext, TenantContext } from '../kernel/context.js';
import type { Prisma } from './generated/client.js';
import type { PlatformTx, TenantTx } from './transactions.js';

export interface AuditEntry {
  /** `<module>.<resource>.<past tense>`, for example `auth.user.created`. */
  readonly action: string;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly reason?: string | null;
  /** Never put a password, PIN, token or key in these. */
  readonly before?: Prisma.InputJsonValue;
  readonly after?: Prisma.InputJsonValue;
}

const content = (e: AuditEntry) => ({
  action: e.action,
  entityType: e.entityType,
  entityId: e.entityId ?? null,
  reason: e.reason ?? null,
  ...(e.before === undefined ? {} : { before: e.before }),
  ...(e.after === undefined ? {} : { after: e.after }),
});

/** Append-only journal the customer can read. Written in the transaction it describes. */
export async function recordAudit(tx: TenantTx, ctx: TenantContext, e: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      ...content(e),
      tenantId: ctx.tenantId,
      userId: ctx.identity.userId,
      scopeDossierId: ctx.dossierId,
      ipAddress: ctx.ip,
      requestId: ctx.requestId,
      createdAt: ctx.now,
    },
  });
}

/** The vendor's own journal. */
export async function recordPlatformAudit(
  tx: PlatformTx,
  ctx: PlatformContext,
  e: AuditEntry & { readonly tenantId?: string | null },
): Promise<void> {
  await tx.platformAuditLog.create({
    data: {
      ...content(e),
      tenantId: e.tenantId ?? null,
      platformUserId: ctx.identity.platformUserId,
      ipAddress: ctx.ip,
      createdAt: ctx.now,
    },
  });
}
