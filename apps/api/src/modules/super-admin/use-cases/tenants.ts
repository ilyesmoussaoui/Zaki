import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import { fromDbDate } from '../domain/calendar.js';
import {
  canApply,
  statusAfterReactivation,
  type TenantAction,
  type TenantStatus,
} from '../domain/tenant-lifecycle.js';
import { consumeQuota, releaseQuota } from '../../entitlements/index.js';
import { without } from '../domain/without.js';
import type { Deps } from '../ports.js';
import {
  assertDossierFree,
  dossierColumns,
  lockTenant,
  readDossier,
  readTenant,
  updateTenant,
  wilayaId,
  type DossierInput,
  type LockedTenant,
} from '../repository/tenants.js';
import { currentRights } from '../rights.js';
import { unitOfWork } from '../unit-of-work.js';
import { addCompany, homeNode } from './open-account.js';

type UpdateBody = z.output<typeof platform.tenants.update.body>;
type StatusBody = z.output<typeof platform.tenants.suspend.body>;
type DossierPatchBody = z.output<typeof platform.tenants.updateDossier.body>;

const given = <T extends object>(fields: T) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export async function editTenant(deps: Deps, ctx: PlatformContext, id: string, body: UpdateBody) {
  return unitOfWork(deps, async (tx) => {
    const before = await lockTenant(tx, id, body.version);
    const { wilayaCode, ...fields } = without(body, 'version');
    const changes = {
      ...given(fields),
      ...(wilayaCode !== undefined && {
        wilayaId: wilayaCode === null ? null : await wilayaId(tx, wilayaCode),
      }),
    };
    await updateTenant(tx, id, changes);
    await recordPlatformAudit(tx, ctx, {
      tenantId: id,
      action: 'super-admin.tenant.updated',
      entityType: 'tenant',
      entityId: id,
      before: Object.fromEntries(
        Object.keys(changes).map((key) => [key, String(before[key as keyof typeof before] ?? '')]),
      ),
      after: changes,
    });
    return readTenant(tx, id, ctx.now);
  });
}

async function returnStatus(
  tx: PlatformTx,
  tenant: LockedTenant,
  today: string,
): Promise<TenantStatus> {
  const subscription = await tx.subscription.findFirst({
    where: { tenantId: tenant.id },
    orderBy: { currentPeriodEnd: 'desc' },
  });
  return statusAfterReactivation({
    subscription: subscription && {
      status: subscription.status,
      currentPeriodEnd: fromDbDate(subscription.currentPeriodEnd),
    },
    trialEndsOn: tenant.trialEndsAt && fromDbDate(tenant.trialEndsAt),
    today,
  });
}

/** Suspend, reactivate and archive. The rights follow through a new snapshot at once. */
export async function changeStatus(
  deps: Deps,
  ctx: PlatformContext,
  id: string,
  action: Extract<TenantAction, 'SUSPEND' | 'REACTIVATE' | 'ARCHIVE'>,
  body: StatusBody,
) {
  return unitOfWork(deps, async (tx, afterCommit) => {
    const tenant = await lockTenant(tx, id, body.version);
    if (!canApply(action, tenant.status))
      throw new AppError('resource.invalid_state', { params: { state: tenant.status, action } });
    const status =
      action === 'SUSPEND'
        ? 'SUSPENDED'
        : action === 'ARCHIVE'
          ? 'ARCHIVED'
          : await returnStatus(tx, tenant, ctx.fiscalDate);
    const stopped = action !== 'REACTIVATE';
    await updateTenant(tx, id, {
      status,
      suspendedAt: stopped ? (tenant.suspendedAt ?? ctx.now) : null,
      suspensionReason: stopped ? body.reason : null,
      archivedAt: action === 'ARCHIVE' ? ctx.now : null,
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId: id,
      action: `super-admin.tenant.${{ SUSPEND: 'suspended', REACTIVATE: 'reactivated', ARCHIVE: 'archived' }[action]}`,
      entityType: 'tenant',
      entityId: id,
      reason: body.reason,
      before: { status: tenant.status },
      after: { status },
    });
    // A prospect never had rights to withdraw.
    if (tenant.status !== 'PROSPECT') {
      await deps.db.setTenant(tx, id);
      const { announce } = await deps.entitlements.publishSnapshot(tx, {
        tenantId: id,
        reason: body.reason,
        now: ctx.now,
      });
      afterCommit(announce);
    }
    return readTenant(tx, id, ctx.now);
  });
}

const OPEN_STATUSES: ReadonlySet<TenantStatus> = new Set(['TRIAL', 'ACTIVE', 'PAST_DUE']);

export async function addDossier(
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  dossier: DossierInput,
) {
  return unitOfWork(deps, async (tx) => {
    const tenant = await lockTenant(tx, tenantId);
    if (!OPEN_STATUSES.has(tenant.status))
      throw new AppError('resource.invalid_state', { params: { state: tenant.status } });
    await deps.db.setTenant(tx, tenantId);
    const snapshot = await currentRights(tx, tenantId, ctx.now);
    await consumeQuota(tx, { snapshot, key: 'max_dossiers', fiscalDate: ctx.fiscalDate });
    const id = await addCompany(tx, deps, ctx, { tenantId, dossier, isDefault: false });
    // A customer's own server prepares the company itself, when it receives it.
    const home = await homeNode(tx, tenantId);
    if (home?.kind !== 'LOCAL_SERVER') {
      await deps.provisionCompany(tx, { tenantId, dossierId: id, snapshot, now: ctx.now });
    }
    return readDossier(tx, tenantId, id);
  });
}

export async function updateDossier(
  deps: Deps,
  ctx: PlatformContext,
  ids: { id: string; dossierId: string },
  body: DossierPatchBody,
) {
  return unitOfWork(deps, async (tx) => {
    await lockTenant(tx, ids.id);
    await deps.db.setTenant(tx, ids.id);
    const before = await readDossier(tx, ids.id, ids.dossierId);
    if (before.version !== body.version) throw new AppError('resource.version_conflict');
    if (before.archivedAt)
      throw new AppError('resource.invalid_state', { params: { state: 'ARCHIVED' } });
    const { reason, ...fields } = without(body, 'version');
    const columns = await dossierColumns(tx, fields);
    await assertDossierFree(tx, ids.id, {
      nif: (columns as { nif?: string }).nif,
      exceptId: ids.dossierId,
    });
    await tx.dossier.update({
      where: { tenantId_id: { tenantId: ids.id, id: ids.dossierId } },
      data: { ...columns, version: { increment: 1 } },
    });
    const after = await readDossier(tx, ids.id, ids.dossierId);
    const changed = (Object.keys(fields) as (keyof typeof after)[]).filter(
      (key) => before[key] !== after[key],
    );
    const pick = (view: typeof after) =>
      Object.fromEntries(changed.map((key) => [key, (view[key] ?? null) as string | null]));
    await recordPlatformAudit(tx, ctx, {
      tenantId: ids.id,
      action: 'super-admin.dossier.updated',
      entityType: 'dossier',
      entityId: ids.dossierId,
      reason,
      before: pick(before),
      after: pick(after),
    });
    return after;
  });
}

export async function archiveDossier(
  deps: Deps,
  ctx: PlatformContext,
  ids: { id: string; dossierId: string },
  body: StatusBody,
) {
  return unitOfWork(deps, async (tx) => {
    await lockTenant(tx, ids.id);
    await deps.db.setTenant(tx, ids.id);
    const dossier = await readDossier(tx, ids.id, ids.dossierId);
    if (dossier.version !== body.version) throw new AppError('resource.version_conflict');
    if (dossier.isDefault || dossier.archivedAt)
      throw new AppError('resource.invalid_state', {
        params: { state: dossier.isDefault ? 'DEFAULT' : 'ARCHIVED' },
      });
    await tx.dossier.update({
      where: { tenantId_id: { tenantId: ids.id, id: ids.dossierId } },
      data: { archivedAt: ctx.now, version: { increment: 1 } },
    });
    await releaseQuota(tx, {
      snapshot: await currentRights(tx, ids.id, ctx.now),
      key: 'max_dossiers',
      fiscalDate: ctx.fiscalDate,
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId: ids.id,
      action: 'super-admin.dossier.archived',
      entityType: 'dossier',
      entityId: ids.dossierId,
      reason: body.reason,
    });
    return readDossier(tx, ids.id, ids.dossierId);
  });
}
