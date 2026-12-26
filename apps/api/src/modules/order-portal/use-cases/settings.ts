import type { api, BodyOf } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { invalidField, onConstraint } from '../../catalog-colisage/index.js';
import type { OrderPortalDeps } from '../ports.js';
import { readSettings } from '../repository.js';
import { supplierOf } from './front.js';

type View = z.input<typeof api.portalSettings>;

async function view(deps: OrderPortalDeps, tx: TenantTx, ctx: TenantContext): Promise<View> {
  const d = inDossier(ctx);
  const { hiddenFamilyIds, ...rules } = await readSettings(tx, d.dossierId);
  const { tenant, company } = await supplierOf(tx, d);
  const first = await tx.dossier.count({ where: { archivedAt: null } });
  // A customer with one company gives a shorter address.
  const path =
    first === 1 ? `/portail/${tenant}` : `/portail/${tenant}/${encodeURIComponent(company)}`;
  return {
    ...rules,
    hiddenFamilyIds: [...hiddenFamilyIds],
    address: new URL(path, deps.publicUrl).href,
  };
}

export const read = (deps: OrderPortalDeps, ctx: TenantContext): Promise<View> =>
  deps.db.withTenant(ctx, (tx) => view(deps, tx, ctx));

export const save = (
  deps: OrderPortalDeps,
  { version, hiddenFamilyIds, ...rules }: BodyOf<typeof api.portalAdmin.saveSettings>,
  ctx: TenantContext,
): Promise<View> =>
  deps.db.withTenant(ctx, async (tx) => {
    const { tenantId, dossierId } = inDossier(ctx);
    const before = await readSettings(tx, dossierId);
    // Two people saving for the first time: the second one meets the row of the first.
    const conflict = () => new AppError('resource.version_conflict');
    if (version === 0) {
      await onConstraint(tx.portalSettings.create({ data: { tenantId, dossierId, ...rules } }), {
        duplicate: conflict,
      });
    } else {
      const { count } = await tx.portalSettings.updateMany({
        where: { dossierId, version },
        data: { ...rules, version: { increment: 1 } },
      });
      if (count === 0) throw conflict();
    }
    await tx.portalHiddenFamily.deleteMany({ where: { dossierId } });
    await onConstraint(
      tx.portalHiddenFamily.createMany({
        data: [...new Set(hiddenFamilyIds)].map((familyId) => ({ tenantId, dossierId, familyId })),
      }),
      { reference: () => invalidField('hiddenFamilyIds', 'unknown') },
    );
    await recordAudit(tx, ctx, {
      action: 'portal.settings.updated',
      entityType: 'dossier',
      entityId: dossierId,
      before: { ...before, hiddenFamilyIds: [...before.hiddenFamilyIds] },
      after: { ...rules, hiddenFamilyIds },
    });
    return view(deps, tx, ctx);
  });
