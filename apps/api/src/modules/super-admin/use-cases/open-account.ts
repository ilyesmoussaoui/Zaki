import { createHash, createPublicKey } from 'node:crypto';
import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import type { PlatformTx } from '../../../platform/database/index.js';
import { recordPlatformAudit } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import { consumeQuota, effectiveSnapshot, recordQuota } from '../../entitlements/index.js';
import type { Deps } from '../ports.js';
import {
  assertDossierFree,
  dossierColumns,
  lockTenant,
  presetId,
  readTenant,
  updateTenant,
  wilayaId,
  type DossierInput,
} from '../repository/tenants.js';
import { invalidField, unitOfWork, type AfterCommit } from '../unit-of-work.js';
import { startSubscription } from './subscriptions.js';

type CreateBody = z.output<typeof platform.tenants.create.body>;
type OpenBody = z.output<typeof platform.tenants.open.body>;
type OwnerInput = NonNullable<CreateBody['owner']>;

const DAY_MS = 86_400_000;

/** The cloud signs for every cloud customer. A local server brings its own key when it enrols. */
async function createCloudNode(tx: PlatformTx, deps: Deps, tenantId: string, now: Date) {
  const pem = deps.config.cloudNode?.publicKeyPem;
  if (!pem) throw new Error('A cloud installation has a cloud node key');
  const der = createPublicKey(pem).export({ type: 'spki', format: 'der' });
  const node = await tx.syncNode.create({
    data: {
      tenantId,
      code: 'CLOUD',
      name: 'Zaki Cloud',
      kind: 'CLOUD',
      status: 'ACTIVE',
      publicKey: pem,
      fingerprintHash: createHash('sha256').update(der).digest('hex'),
      lastSeenAt: now,
    },
  });
  return node.id;
}

/** The machine that writes for this customer: ours, or a server of their own. */
export const homeNode = (tx: PlatformTx, tenantId: string) =>
  tx.syncNode.findFirst({
    where: {
      tenantId,
      kind: { in: ['CLOUD', 'LOCAL_SERVER'] },
      status: { in: ['ACTIVE', 'QUARANTINED'] },
    },
    select: { id: true, kind: true },
  });

/** Adds a company with its head office. `app.tenant_id` must be set. */
export async function addCompany(
  tx: PlatformTx,
  deps: Deps,
  ctx: PlatformContext,
  input: { tenantId: string; dossier: DossierInput; isDefault: boolean },
): Promise<string> {
  const { tenantId, dossier, isDefault } = input;
  const columns = await dossierColumns(tx, dossier);
  await assertDossierFree(tx, tenantId, {
    code: dossier.code,
    nif: (columns as { nif?: string }).nif,
  });
  const home = await homeNode(tx, tenantId);
  const row = await tx.dossier.create({
    data: {
      ...(columns as Omit<DossierInput, 'wilayaCode'> & { wilayaId: string }),
      tenantId,
      isDefault,
      homeNodeId: home?.id ?? null,
    } as Parameters<typeof tx.dossier.create>[0]['data'],
  });
  await tx.establishment.create({
    data: {
      tenantId,
      dossierId: row.id,
      code: 'SIEGE',
      name: 'Siège',
      nameAr: 'المقر الرئيسي',
      address: row.address,
      addressAr: row.addressAr,
      wilayaId: row.wilayaId,
      phone: row.phone,
      nis: row.nis,
      ai: row.ai,
      isHeadOffice: true,
    },
  });
  await recordPlatformAudit(tx, ctx, {
    tenantId,
    action: 'super-admin.dossier.created',
    entityType: 'dossier',
    entityId: row.id,
    after: { code: row.code, legalName: row.legalName, nif: row.nif, rc: row.rc },
  });
  return row.id;
}

async function createCompanyAndOwner(
  tx: PlatformTx,
  deps: Deps,
  ctx: PlatformContext,
  input: {
    tenantId: string;
    deploymentMode: 'CLOUD' | 'HYBRID_LOCAL';
    defaultLocale: 'fr' | 'ar' | 'en';
    dossier: DossierInput | undefined;
    owner: OwnerInput | undefined;
  },
) {
  const { tenantId, dossier, owner } = input;
  if (dossier) {
    if (input.deploymentMode === 'CLOUD') await createCloudNode(tx, deps, tenantId, ctx.now);
    await addCompany(tx, deps, ctx, { tenantId, dossier, isDefault: true });
  }
  if (!owner) return null;
  const created = await deps.auth.provisionTenant(tx, {
    tenantId,
    now: ctx.now,
    owner: {
      username: owner.username,
      fullName: owner.fullName,
      email: owner.email ?? null,
      phone: owner.phone ?? null,
      locale: owner.locale ?? input.defaultLocale,
    },
  });
  return { username: owner.username, temporaryPassword: created.temporaryPassword };
}

/** Starts the trial or the subscription, then grants the rights. */
async function begin(
  tx: PlatformTx,
  afterCommit: AfterCommit,
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  start: OpenBody['start'],
) {
  if (start.kind === 'TRIAL') {
    const trialEndsAt = new Date(ctx.now.getTime() + start.days * DAY_MS);
    await tx.tenant.update({ where: { id: tenantId }, data: { status: 'TRIAL', trialEndsAt } });
  } else {
    await tx.tenant.update({ where: { id: tenantId }, data: { status: 'ACTIVE' } });
    await startSubscription(tx, ctx, tenantId, start.subscription);
  }
  // The first company and the owner take the first places, once there are limits to count against.
  const reason = 'super-admin.tenant.opened';
  const { snapshot, announce } = await deps.entitlements.publishSnapshot(tx, {
    tenantId,
    reason,
    now: ctx.now,
  });
  const quota = { snapshot: effectiveSnapshot(snapshot, ctx.now), fiscalDate: ctx.fiscalDate };
  await consumeQuota(tx, { ...quota, key: 'max_dossiers' });
  await recordQuota(tx, { ...quota, key: 'max_users' });
  const company = await tx.dossier.findFirstOrThrow({
    where: { tenantId, isDefault: true },
    select: { id: true },
  });
  await deps.provisionCompany(tx, {
    tenantId,
    dossierId: company.id,
    snapshot: quota.snapshot,
    now: ctx.now,
  });
  afterCommit(announce);
}

export async function createTenant(deps: Deps, ctx: PlatformContext, body: CreateBody) {
  const { start } = body;
  if (start.kind !== 'PROSPECT') {
    if (!body.dossier) throw invalidField('dossier', 'required');
    if (!body.owner) throw invalidField('owner', 'required');
  }
  return unitOfWork(deps, async (tx, afterCommit) => {
    if (await tx.tenant.findUnique({ where: { slug: body.slug } }))
      throw new AppError('resource.already_exists', { params: { field: 'slug' } });
    const region = body.wilayaCode ?? body.dossier?.wilayaCode;
    const defaultLocale = body.defaultLocale ?? 'fr';
    const tenant = await tx.tenant.create({
      data: {
        slug: body.slug,
        displayName: body.displayName,
        status: 'PROSPECT',
        deploymentMode: body.deploymentMode,
        presetId: await presetId(tx, body.preset),
        wilayaId: region ? await wilayaId(tx, region) : null,
        contactName: body.contactName ?? null,
        contactPhone: body.contactPhone ?? null,
        contactEmail: body.contactEmail ?? null,
        internalNotes: body.internalNotes ?? null,
        defaultLocale,
        createdAt: ctx.now,
      },
    });
    await deps.db.setTenant(tx, tenant.id);
    const owner = await createCompanyAndOwner(tx, deps, ctx, {
      tenantId: tenant.id,
      deploymentMode: body.deploymentMode,
      defaultLocale,
      dossier: body.dossier,
      owner: body.owner,
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId: tenant.id,
      action: 'super-admin.tenant.created',
      entityType: 'tenant',
      entityId: tenant.id,
      after: { slug: body.slug, preset: body.preset, start: start.kind },
    });
    if (start.kind !== 'PROSPECT') await begin(tx, afterCommit, deps, ctx, tenant.id, start);
    return { tenant: await readTenant(tx, tenant.id, ctx.now), owner };
  });
}

/** Turns a prospect into a customer, asking only for what was not saved before. */
export async function openTenant(deps: Deps, ctx: PlatformContext, id: string, body: OpenBody) {
  return unitOfWork(deps, async (tx, afterCommit) => {
    const tenant = await lockTenant(tx, id, body.version);
    if (tenant.status !== 'PROSPECT')
      throw new AppError('resource.invalid_state', { params: { state: tenant.status } });
    await deps.db.setTenant(tx, id);
    const [hasCompany, hasOwner] = [
      (await tx.dossier.count({ where: { tenantId: id } })) > 0,
      (await tx.user.count({ where: { tenantId: id, isTenantOwner: true } })) > 0,
    ];
    for (const [field, saved, given] of [
      ['dossier', hasCompany, body.dossier],
      ['owner', hasOwner, body.owner],
    ] as const) {
      if (!saved && !given) throw invalidField(field, 'required');
      if (saved && given) throw invalidField(field, 'already_saved');
    }
    const owner = await createCompanyAndOwner(tx, deps, ctx, {
      tenantId: id,
      deploymentMode: tenant.deploymentMode,
      defaultLocale: tenant.defaultLocale,
      dossier: body.dossier,
      owner: body.owner,
    });
    await updateTenant(tx, id, {});
    await begin(tx, afterCommit, deps, ctx, id, body.start);
    await recordPlatformAudit(tx, ctx, {
      tenantId: id,
      action: 'super-admin.tenant.opened',
      entityType: 'tenant',
      entityId: id,
      before: { status: 'PROSPECT' },
      after: { start: body.start.kind },
    });
    return { tenant: await readTenant(tx, id, ctx.now), owner };
  });
}
