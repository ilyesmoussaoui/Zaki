import type { RequestMeta } from '../../platform/kernel/index.js';
import type { PlatformTx, TenantTx } from '../../platform/database/index.js';

/** For events that happen before a session exists, so there is no context to record from. */
export async function auditSignIn(
  tx: TenantTx,
  tenantId: string,
  userId: string,
  action: 'auth.session.opened' | 'auth.session.refused',
  meta: RequestMeta,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      tenantId,
      userId,
      action,
      entityType: 'user',
      entityId: userId,
      ipAddress: meta.ip,
      requestId: meta.requestId,
      createdAt: meta.now,
    },
  });
}

export async function auditPlatformSignIn(
  tx: PlatformTx,
  platformUserId: string,
  action: 'platform.session.opened' | 'platform.session.refused' | 'platform.totp.enrolled',
  meta: RequestMeta,
): Promise<void> {
  await tx.platformAuditLog.create({
    data: {
      platformUserId,
      action,
      entityType: 'platform_user',
      entityId: platformUserId,
      ipAddress: meta.ip,
      createdAt: meta.now,
    },
  });
}
