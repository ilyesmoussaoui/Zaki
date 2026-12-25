import {
  MODULE_KEYS,
  MODULES,
  QUOTA_KEYS,
  type EntitlementSnapshot,
  type ModuleKey,
  type QuotaKey,
} from '@zaki/contracts';

/**
 * Modules switched on by hand that stay off because another one is missing. The screen proposes
 * the missing ones; they are never added silently.
 */
export function missingDependencies(
  overrides: ReadonlyMap<string, { state: string; expiresAt: string | null }>,
  after: Pick<EntitlementSnapshot, 'modules'>,
  now: Date,
): { module: ModuleKey; requires: ModuleKey }[] {
  return MODULE_KEYS.filter((module) => {
    const override = overrides.get(module);
    const active =
      override?.state === 'ON' &&
      (override.expiresAt === null || new Date(override.expiresAt) > now);
    return active && !after.modules[module];
  }).flatMap((module) =>
    MODULES[module].requires
      .filter((requires) => !after.modules[requires])
      .map((requires) => ({ module, requires })),
  );
}

/** Lowering a limit below what is in use removes nothing. It blocks the next creation. */
export function exceededQuotas(
  after: Pick<EntitlementSnapshot, 'quotas'>,
  usage: Readonly<Record<QuotaKey, number>>,
) {
  return QUOTA_KEYS.flatMap((quota: QuotaKey) => {
    const limit = after.quotas[quota];
    const used = usage[quota];
    return limit !== null && used > limit ? [{ quota, used, limit }] : [];
  });
}
