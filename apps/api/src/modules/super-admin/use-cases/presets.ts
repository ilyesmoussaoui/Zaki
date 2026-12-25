import type { platform, PresetCode } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import { descendantsOf, presetFaults, resolvePreset } from '../domain/preset.js';
import type { Deps } from '../ports.js';
import {
  lockPresets,
  readPresets,
  tenantsOnPresets,
  writePreset,
  type StoredPreset,
} from '../repository/entitlements.js';
import { computeRights, effectOf } from '../rights.js';
import { rehearse, unitOfWork } from '../unit-of-work.js';
import { tokenFor } from './entitlements.js';

type Change = z.output<typeof platform.entitlements.previewPreset.body>;
type ApplyBody = z.output<typeof platform.entitlements.updatePreset.body>;
type Preview = z.input<typeof platform.presetPreview>;
type PresetView = z.input<typeof platform.preset>;

function toView(preset: StoredPreset, all: readonly StoredPreset[]): PresetView {
  const reach = new Set(descendantsOf(preset.code, all));
  return {
    code: preset.code as PresetCode,
    nameFr: preset.nameFr,
    nameAr: preset.nameAr,
    parent: preset.parent as PresetCode | null,
    own: { modules: preset.modules, flags: preset.flags, quotas: preset.quotas },
    resolved: resolvePreset(preset.code, all),
    tenantCount: all.filter((p) => reach.has(p.code)).reduce((sum, p) => sum + p.tenantCount, 0),
    version: preset.version,
  };
}

export async function listPresets(deps: Deps): Promise<PresetView[]> {
  const all = await deps.db.withPlatform(readPresets);
  return all.map((preset) => toView(preset, all));
}

/** Changes the preset and measures what each customer gains or loses. */
async function perform(
  tx: PlatformTx,
  deps: Deps,
  ctx: PlatformContext,
  code: string,
  change: Change,
) {
  await lockPresets(tx);
  const before = await readPresets(tx);
  const preset = before.find((p) => p.code === code);
  if (!preset) throw new AppError('resource.not_found');
  const reach = descendantsOf(code, before);
  const tenants = await tenantsOnPresets(tx, reach);

  const rightsBefore = new Map<string, Awaited<ReturnType<typeof computeRights>>>();
  for (const { id } of tenants) {
    await deps.db.setTenant(tx, id);
    rightsBefore.set(id, await computeRights(tx, id, ctx.now));
  }
  await writePreset(tx, preset.id, change);
  const after = await readPresets(tx);
  const faults = presetFaults(code, after);
  if (faults.length > 0)
    throw new AppError('request.invalid', {
      fields: faults.map((f) => ({
        path: f.path,
        code: f.requires ? `${f.code}:${f.requires}` : f.code,
      })),
    });

  const affected: Preview['affected'] = [];
  for (const { id, displayName } of tenants) {
    await deps.db.setTenant(tx, id);
    const old = rightsBefore.get(id);
    if (!old) continue;
    const next = await computeRights(tx, id, ctx.now);
    const effect = effectOf(old.features, next.features);
    const turnedOff = [...effect.turnedOff.modules, ...effect.turnedOff.flags];
    if (!effect.turnedOn.length && !turnedOff.length && !effect.quotasChanged.length) continue;
    const preflight = await deps.entitlements.runPreflight(tx, {
      tenantId: id,
      turnedOff: effect.turnedOff,
    });
    affected.push({ tenantId: id, displayName, ...effect, turnedOff, preflight });
  }
  const preview: Preview = {
    previewToken: tokenFor({
      code,
      change,
      versions: before.map((p) => [p.code, p.version]),
      tenants: [...rightsBefore].map(([id, rights]) => [id, rights.basis]),
    }),
    affected,
    unaffectedCount: tenants.length - affected.length,
  };
  return { preview, preset, after };
}

export async function previewPreset(
  deps: Deps,
  ctx: PlatformContext,
  code: string,
  change: Change,
): Promise<Preview> {
  return rehearse(deps, async (tx) => (await perform(tx, deps, ctx, code, change)).preview);
}

export async function updatePreset(
  deps: Deps,
  ctx: PlatformContext,
  code: string,
  body: ApplyBody,
): Promise<PresetView> {
  const { previewToken, reason, ...change } = body;
  return unitOfWork(deps, async (tx, afterCommit) => {
    const { preview, preset, after } = await perform(tx, deps, ctx, code, change);
    if (preview.previewToken !== previewToken) throw new AppError('entitlements.preview_stale');
    for (const { displayName, preflight } of preview.affected) {
      const [blocker] = preflight.blockers;
      if (blocker)
        throw new AppError('entitlements.preflight_blocked', {
          params: {
            tenant: displayName,
            module: blocker.module,
            issue: blocker.code,
            count: blocker.count,
          },
        });
    }
    for (const { tenantId } of preview.affected) {
      await deps.db.setTenant(tx, tenantId);
      const { announce } = await deps.entitlements.publishSnapshot(tx, {
        tenantId,
        reason,
        now: ctx.now,
      });
      afterCommit(announce);
    }
    await recordPlatformAudit(tx, ctx, {
      action: 'super-admin.preset.changed',
      entityType: 'preset',
      entityId: preset.id,
      reason,
      after: {
        code,
        change: JSON.parse(JSON.stringify(change)),
        affected: preview.affected.length,
      },
    });
    const saved = after.find((p) => p.code === code);
    if (!saved) throw new Error('The preset vanished inside its own transaction');
    return toView(saved, after);
  });
}
