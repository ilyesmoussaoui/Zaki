import type { FlagKey, ModuleKey, platform, QuotaKey } from '@zaki/contracts';
import type { z } from 'zod';
import type { PlatformTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import type { PresetRow } from '../domain/preset.js';

export type EntitlementView = z.input<typeof platform.entitlementView>;
type SwitchChange = { state: 'INHERIT' | 'ON' | 'OFF'; expiresAt: string | null };
type QuotaChange = 'INHERIT' | { limit: number | null; expiresAt: string | null };

const entries = <K extends string, V>(changes: Partial<Record<K, V>>) =>
  Object.entries(changes) as [K, V][];
const toNumber = (value: bigint | null) => (value === null ? null : Number(value));
const toBigInt = (value: number | null) => (value === null ? null : BigInt(value));

/** Everything set by hand for one customer, by key. */
export async function readOverrides(tx: PlatformTx, tenantId: string) {
  const modules = await tx.tenantModuleOverride.findMany({ where: { tenantId } });
  const flags = await tx.tenantFlagOverride.findMany({ where: { tenantId } });
  const quotas = await tx.tenantQuotaOverride.findMany({ where: { tenantId } });
  const toggle = (row: (typeof modules)[number] | (typeof flags)[number]) => ({
    state: row.state,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    reason: row.reason,
  });
  return {
    modules: new Map(modules.map((row) => [row.moduleKey, toggle(row)])),
    flags: new Map(flags.map((row) => [row.flagKey, toggle(row)])),
    quotas: new Map(
      quotas.map((row) => [
        row.quotaKey,
        { limit: toNumber(row.limitValue), expiresAt: row.expiresAt?.toISOString() ?? null },
      ]),
    ),
  };
}

export async function writeOverrides(
  tx: PlatformTx,
  tenantId: string,
  change: {
    modules: Partial<Record<ModuleKey, SwitchChange>>;
    flags: Partial<Record<FlagKey, SwitchChange>>;
    quotas: Partial<Record<QuotaKey, QuotaChange>>;
  },
  by: { setById: string; reason: string | null },
): Promise<void> {
  const expiry = (value: string | null) => (value === null ? null : new Date(value));
  for (const [moduleKey, { state, expiresAt }] of entries(change.modules)) {
    if (state === 'INHERIT') {
      await tx.tenantModuleOverride.deleteMany({ where: { tenantId, moduleKey } });
      continue;
    }
    const data = { state, expiresAt: expiry(expiresAt), ...by };
    await tx.tenantModuleOverride.upsert({
      where: { tenantId_moduleKey: { tenantId, moduleKey } },
      create: { tenantId, moduleKey, ...data },
      update: data,
    });
  }
  for (const [flagKey, { state, expiresAt }] of entries(change.flags)) {
    if (state === 'INHERIT') {
      await tx.tenantFlagOverride.deleteMany({ where: { tenantId, flagKey } });
      continue;
    }
    const data = { state, expiresAt: expiry(expiresAt), ...by };
    await tx.tenantFlagOverride.upsert({
      where: { tenantId_flagKey: { tenantId, flagKey } },
      create: { tenantId, flagKey, ...data },
      update: data,
    });
  }
  for (const [quotaKey, value] of entries(change.quotas)) {
    if (value === 'INHERIT') {
      await tx.tenantQuotaOverride.deleteMany({ where: { tenantId, quotaKey } });
      continue;
    }
    const data = { limitValue: toBigInt(value.limit), expiresAt: expiry(value.expiresAt), ...by };
    await tx.tenantQuotaOverride.upsert({
      where: { tenantId_quotaKey: { tenantId, quotaKey } },
      create: { tenantId, quotaKey, ...data },
      update: data,
    });
  }
}

export interface StoredPreset extends PresetRow {
  readonly id: string;
  readonly nameFr: string;
  readonly nameAr: string;
  readonly version: number;
  /** Customers directly on this preset. */
  readonly tenantCount: number;
}

export async function readPresets(tx: PlatformTx): Promise<StoredPreset[]> {
  const rows = await tx.preset.findMany({
    include: {
      parent: { select: { code: true } },
      presetModules: true,
      presetFlags: true,
      presetQuotas: true,
      _count: { select: { tenants: true } },
    },
    orderBy: { sortOrder: 'asc' },
  });
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    nameFr: row.nameFr,
    nameAr: row.nameAr,
    version: row.version,
    parent: row.parent?.code ?? null,
    tenantCount: row._count.tenants,
    modules: Object.fromEntries(row.presetModules.map((m) => [m.moduleKey, m.enabled])),
    flags: Object.fromEntries(row.presetFlags.map((f) => [f.flagKey, f.enabled])),
    quotas: Object.fromEntries(row.presetQuotas.map((q) => [q.quotaKey, toNumber(q.limitValue)])),
  }));
}

export async function lockPresets(tx: PlatformTx): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM presets ORDER BY id FOR NO KEY UPDATE`;
}

export async function writePreset(
  tx: PlatformTx,
  presetId: string,
  change: {
    modules: Partial<Record<ModuleKey, boolean | null>>;
    flags: Partial<Record<FlagKey, boolean | null>>;
    quotas: Partial<Record<QuotaKey, 'INHERIT' | number | null>>;
  },
): Promise<void> {
  for (const [moduleKey, enabled] of entries(change.modules)) {
    if (enabled === null) await tx.presetModule.deleteMany({ where: { presetId, moduleKey } });
    else
      await tx.presetModule.upsert({
        where: { presetId_moduleKey: { presetId, moduleKey } },
        create: { presetId, moduleKey, enabled },
        update: { enabled },
      });
  }
  for (const [flagKey, enabled] of entries(change.flags)) {
    if (enabled === null) await tx.presetFlag.deleteMany({ where: { presetId, flagKey } });
    else
      await tx.presetFlag.upsert({
        where: { presetId_flagKey: { presetId, flagKey } },
        create: { presetId, flagKey, enabled },
        update: { enabled },
      });
  }
  for (const [quotaKey, limit] of entries(change.quotas)) {
    if (limit === 'INHERIT') {
      await tx.presetQuota.deleteMany({ where: { presetId, quotaKey } });
      continue;
    }
    const limitValue = toBigInt(limit);
    await tx.presetQuota.upsert({
      where: { presetId_quotaKey: { presetId, quotaKey } },
      create: { presetId, quotaKey, limitValue },
      update: { limitValue },
    });
  }
  await tx.preset.update({ where: { id: presetId }, data: { version: { increment: 1 } } });
}

/** Customers with rights that depend on these presets. A prospect has none yet. */
export async function tenantsOnPresets(tx: PlatformTx, codes: string[]) {
  return tx.tenant.findMany({
    where: { preset: { code: { in: codes } }, status: { not: 'PROSPECT' } },
    select: { id: true, displayName: true },
    orderBy: { id: 'asc' },
  });
}

export async function tenantState(tx: PlatformTx, id: string) {
  const row = await tx.tenant.findUnique({
    where: { id },
    select: { status: true, preset: { select: { code: true } } },
  });
  if (!row) throw new AppError('resource.not_found');
  return { status: row.status, presetCode: row.preset?.code ?? null };
}
