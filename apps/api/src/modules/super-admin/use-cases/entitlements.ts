import {
  FLAG_KEYS,
  MODULE_KEYS,
  MODULES,
  QUOTA_KEYS,
  type platform,
  type PresetCode,
} from '@zaki/contracts';
import { canonicalize, sha256Hex, type CanonicalValue } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import { exceededQuotas, missingDependencies } from '../domain/entitlement-change.js';
import type { Deps } from '../ports.js';
import {
  readOverrides,
  tenantState,
  writeOverrides,
  type EntitlementView,
} from '../repository/entitlements.js';
import { lockTenant, presetId, updateTenant } from '../repository/tenants.js';
import { computeRights, effectOf, usageOf, why } from '../rights.js';
import { invalidField, rehearse, unitOfWork } from '../unit-of-work.js';

export type Change = z.output<typeof platform.entitlementChange>;
type ApplyBody = z.output<typeof platform.entitlements.apply.body>;
type Preview = z.input<typeof platform.entitlementPreview>;

/** Identifies a change together with the state it was computed from. */
export function tokenFor(parts: unknown): string {
  // The canonical form has no numbers, so limits are hashed as text.
  const plain = JSON.parse(
    JSON.stringify(parts, (_, v: unknown) => (typeof v === 'number' ? `#${v}` : v)),
  ) as CanonicalValue;
  return sha256Hex(canonicalize(plain));
}

function assertChange(change: Change, now: Date): void {
  for (const key of MODULE_KEYS) {
    const state = change.modules[key]?.state;
    if (state === 'OFF' && 'core' in MODULES[key])
      throw invalidField(`modules.${key}`, 'core_module');
    if (state === 'ON' && MODULES[key].availability === 'PLANNED')
      throw new AppError('entitlements.module_not_available', { params: { module: key } });
  }
  for (const [group, values] of Object.entries({
    modules: change.modules,
    flags: change.flags,
    quotas: change.quotas,
  }))
    for (const [key, value] of Object.entries(values))
      if (typeof value === 'object' && value.expiresAt && new Date(value.expiresAt) <= now)
        throw invalidField(`${group}.${key}.expiresAt`, 'in_the_past');
}

/** Writes the change and describes its effect. Used for the preview and for the real thing. */
async function perform(
  tx: PlatformTx,
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  change: Change,
  reason: string | null,
): Promise<Preview> {
  assertChange(change, ctx.now);
  const tenant = await lockTenant(tx, tenantId);
  if (tenant.status === 'PROSPECT' || tenant.status === 'ARCHIVED')
    throw new AppError('resource.invalid_state', { params: { state: tenant.status } });
  await deps.db.setTenant(tx, tenantId);

  const before = await computeRights(tx, tenantId, ctx.now);
  await writeOverrides(tx, tenantId, change, { setById: ctx.identity.platformUserId, reason });
  await updateTenant(
    tx,
    tenantId,
    change.preset ? { presetId: await presetId(tx, change.preset) } : {},
  );
  const after = await computeRights(tx, tenantId, ctx.now);
  if (!before.snapshot || !after.snapshot) throw new Error('Only a prospect has no rights');

  const overrides = await readOverrides(tx, tenantId);
  const effect = effectOf(before.features, after.features);
  return {
    previewToken: tokenFor({ tenantId, basis: before.basis, change }),
    before: before.snapshot,
    after: after.snapshot,
    ...effect,
    turnedOff: [...effect.turnedOff.modules, ...effect.turnedOff.flags],
    missingDependencies: missingDependencies(overrides.modules, after.features, ctx.now),
    quotasExceeded: exceededQuotas(after.features, await usageOf(tx, after.snapshot, ctx.now)),
    preflight: await deps.entitlements.runPreflight(tx, {
      tenantId,
      turnedOff: effect.turnedOff,
    }),
  };
}

export async function previewEntitlements(
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  change: Change,
): Promise<Preview> {
  return rehearse(deps, (tx) => perform(tx, deps, ctx, tenantId, change, null));
}

export async function applyEntitlements(
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  body: ApplyBody,
): Promise<EntitlementView> {
  const { previewToken, reason, ...change } = body;
  return unitOfWork(deps, async (tx, afterCommit) => {
    const effect = await perform(tx, deps, ctx, tenantId, change, reason);
    if (effect.previewToken !== previewToken) throw new AppError('entitlements.preview_stale');
    const [missing] = effect.missingDependencies;
    if (missing) throw new AppError('entitlements.dependency_missing', { params: missing });
    // Checked again here: a van may have left on tour since the preview.
    const [blocker] = effect.preflight.blockers;
    if (blocker)
      throw new AppError('entitlements.preflight_blocked', {
        params: { module: blocker.module, issue: blocker.code, count: blocker.count },
      });
    const { announce } = await deps.entitlements.publishSnapshot(tx, {
      tenantId,
      reason,
      now: ctx.now,
    });
    afterCommit(announce);
    await recordPlatformAudit(tx, ctx, {
      tenantId,
      action: 'super-admin.entitlements.changed',
      entityType: 'tenant',
      entityId: tenantId,
      reason,
      after: {
        change: JSON.parse(JSON.stringify(change)),
        turnedOn: effect.turnedOn,
        turnedOff: effect.turnedOff,
        quotasChanged: effect.quotasChanged,
      },
    });
    return viewIn(tx, deps, ctx, tenantId);
  });
}

const forEach = <K extends string, V>(keys: readonly K[], value: (key: K) => V) =>
  Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<K, V>;

async function viewIn(
  tx: PlatformTx,
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
): Promise<EntitlementView> {
  const { presetCode } = await tenantState(tx, tenantId);
  await deps.db.setTenant(tx, tenantId);
  const { features, snapshot, origins } = await computeRights(tx, tenantId, ctx.now);
  const usage = snapshot && (await usageOf(tx, snapshot, ctx.now));
  const overrides = await readOverrides(tx, tenantId);
  return {
    snapshot,
    presetCode: presetCode as PresetCode | null,
    modules: forEach(MODULE_KEYS, (key) => ({
      enabled: features.modules[key],
      ...why(origins.modules[key]),
      override: overrides.modules.get(key) ?? null,
    })),
    flags: forEach(FLAG_KEYS, (key) => ({
      enabled: features.flags[key],
      ...why(origins.flags[key]),
      override: overrides.flags.get(key) ?? null,
    })),
    quotas: forEach(QUOTA_KEYS, (key) => ({
      limit: features.quotas[key],
      layer: why(origins.quotas[key]).layer,
      fromPreset: why(origins.quotas[key]).fromPreset,
      used: usage?.[key] ?? 0,
      override: overrides.quotas.get(key) ?? null,
    })),
  };
}

export async function readEntitlements(deps: Deps, ctx: PlatformContext, tenantId: string) {
  return deps.db.withPlatform((tx) => viewIn(tx, deps, ctx, tenantId));
}
