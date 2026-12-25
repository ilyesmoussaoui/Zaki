import type { DossierContext, TenantContext } from './context.js';
import { AppError } from './errors.js';

/** The company the request works in. Fails when the user has several and chose none. */
export function inDossier(ctx: TenantContext): DossierContext {
  if (!ctx.dossierId) throw new AppError('request.dossier_required');
  return {
    tenantId: ctx.tenantId,
    dossierId: ctx.dossierId,
    userId: ctx.identity.userId,
    requestId: ctx.requestId,
    now: ctx.now,
    fiscalDate: ctx.fiscalDate,
    entitlements: ctx.entitlements,
  };
}
