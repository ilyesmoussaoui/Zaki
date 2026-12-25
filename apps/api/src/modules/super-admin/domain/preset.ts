import {
  FLAG_KEYS,
  FLAGS,
  MODULE_KEYS,
  MODULES,
  QUOTA_KEYS,
  type FlagKey,
  type ModuleKey,
  type QuotaKey,
} from '@zaki/contracts';

/** What one preset sets itself. A key that is absent comes from its parent. */
export interface PresetRow {
  readonly code: string;
  readonly parent: string | null;
  readonly modules: Readonly<Partial<Record<ModuleKey, boolean>>>;
  readonly flags: Readonly<Partial<Record<FlagKey, boolean>>>;
  readonly quotas: Readonly<Partial<Record<QuotaKey, number | null>>>;
}

/** The preset and its parents, nearest first. */
export function chainOf(code: string, all: readonly PresetRow[]): PresetRow[] {
  const chain: PresetRow[] = [];
  let next: string | null = code;
  while (next !== null) {
    const row = all.find((p) => p.code === next);
    if (!row || chain.includes(row)) throw new Error(`Broken preset chain at ${next}`);
    chain.push(row);
    next = row.parent;
  }
  return chain;
}

/** The preset itself and every preset that inherits from it. */
export function descendantsOf(code: string, all: readonly PresetRow[]): string[] {
  return all.filter((p) => chainOf(p.code, all).some((c) => c.code === code)).map((p) => p.code);
}

const record = <K extends string, V>(keys: readonly K[], value: (key: K) => V) =>
  Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<K, V>;

export function resolvePreset(code: string, all: readonly PresetRow[]) {
  const chain = chainOf(code, all);
  return {
    modules: record(MODULE_KEYS, (key) => {
      const setter = chain.find((p) => p.modules[key] !== undefined);
      return {
        enabled: setter?.modules[key] ?? 'core' in MODULES[key],
        fromPreset: setter?.code ?? null,
      };
    }),
    flags: record(FLAG_KEYS, (key) => {
      const setter = chain.find((p) => p.flags[key] !== undefined);
      return {
        enabled: setter?.flags[key] ?? FLAGS[key].default,
        fromPreset: setter?.code ?? null,
      };
    }),
    quotas: record(QUOTA_KEYS, (key) => {
      const setter = chain.find((p) => p.quotas[key] !== undefined);
      return { limit: setter?.quotas[key] ?? null, fromPreset: setter?.code ?? null };
    }),
  };
}

export interface PresetFault {
  readonly preset: string;
  readonly path: string;
  readonly code: 'core_module' | 'module_not_available' | 'requires' | 'limit_required';
  readonly requires?: ModuleKey;
}

/** Faults that would reach every customer of the preset or of one that inherits from it. */
export function presetFaults(code: string, all: readonly PresetRow[]): PresetFault[] {
  return descendantsOf(code, all).flatMap((preset) => {
    const { modules, quotas } = resolvePreset(preset, all);
    const faults: PresetFault[] = [];
    for (const key of MODULE_KEYS) {
      const path = `modules.${key}`;
      if ('core' in MODULES[key] && !modules[key].enabled)
        faults.push({ preset, path, code: 'core_module' });
      if (!modules[key].enabled) continue;
      if (MODULES[key].availability === 'PLANNED')
        faults.push({ preset, path, code: 'module_not_available' });
      for (const requires of MODULES[key].requires)
        if (!modules[requires].enabled) faults.push({ preset, path, code: 'requires', requires });
    }
    // Without a value anywhere, a limit would silently become "unlimited".
    for (const key of QUOTA_KEYS)
      if (quotas[key].fromPreset === null)
        faults.push({ preset, path: `quotas.${key}`, code: 'limit_required' });
    return faults;
  });
}
