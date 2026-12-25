import { AppError, type TenantContext } from '../../platform/kernel/index.js';

/** Who acts, in which company, and when. An event handler has no user. */
export interface Actor {
  readonly tenantId: string;
  readonly dossierId: string;
  readonly userId: string | null;
  readonly now: Date;
  /** Today in Africa/Algiers. */
  readonly fiscalDate: string;
}

/** Sales always happen in one company. A user with several must have chosen one. */
export function actorOf(ctx: TenantContext): Actor {
  if (ctx.dossierId === null) {
    throw new AppError('request.invalid', { fields: [{ path: 'x-dossier-id', code: 'required' }] });
  }
  return {
    tenantId: ctx.tenantId,
    dossierId: ctx.dossierId,
    userId: ctx.identity.userId,
    now: ctx.now,
    fiscalDate: ctx.fiscalDate,
  };
}

export const invalidField = (path: string, code: string) =>
  new AppError('request.invalid', { fields: [{ path, code }] });
