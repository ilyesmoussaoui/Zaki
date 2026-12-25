import {
  FLAG_KEYS,
  FLAGS,
  MODULE_KEYS,
  MODULES,
  PRESET_CODES,
  QUOTA_KEYS,
  type EntitlementSnapshot,
  type FlagKey,
  type ModuleKey,
  type platform,
  type PreflightResult,
  type PresetCode,
  type QuotaKey,
} from '@zaki/contracts';
import type { z } from 'zod';

/** A small stand-in for the API's resolver (contracts.md, section 9). Sample data only. */

export type Preset = z.output<typeof platform.preset>;
type Own = Preset['own'];
export interface StoredPreset {
  code: PresetCode;
  parent: PresetCode | null;
  own: Own;
}
export const storedPresets: StoredPreset[] = [
  {
    code: 'GROSSISTE_ESSENTIEL',
    parent: null,
    own: {
      modules: { wholesale_core: true },
      flags: {},
      quotas: {
        max_users: 3,
        max_warehouses: 1,
        max_cash_vans: 0,
        max_monthly_invoices: 1000,
        max_dossiers: 1,
        storage_mb: 2048,
      },
    },
  },
  {
    code: 'GROSSISTE_PRO',
    parent: 'GROSSISTE_ESSENTIEL',
    own: {
      modules: {
        multi_warehouse: true,
        batch_fefo: true,
        packaging_deposits: true,
        owner_alerts: true,
      },
      flags: { enable_check_portfolio: true },
      quotas: { max_users: 10, max_warehouses: 5, max_monthly_invoices: 5000, storage_mb: 10240 },
    },
  },
  {
    code: 'DISTRIBUTEUR_CASHVAN',
    parent: 'GROSSISTE_PRO',
    own: {
      modules: { cash_van_dsd: true, sales_commissions: true },
      flags: {},
      quotas: {
        max_users: 25,
        max_warehouses: 10,
        max_cash_vans: 10,
        max_monthly_invoices: 20000,
        max_dossiers: 2,
        storage_mb: 20480,
      },
    },
  },
  {
    code: 'ENTERPRISE_SUR_MESURE',
    parent: 'DISTRIBUTEUR_CASHVAN',
    own: {
      modules: { import_d10: true, payroll_hr: true, scf_accounting: true },
      flags: { enable_custom_fields: true, enable_custom_print_templates: true },
      quotas: {
        max_users: null,
        max_warehouses: null,
        max_cash_vans: null,
        max_monthly_invoices: null,
        max_dossiers: null,
        storage_mb: 102400,
      },
    },
  },
];

const record = <Key extends string, Value>(keys: readonly Key[], value: (key: Key) => Value) =>
  Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<Key, Value>;

export function presetOf(
  code: PresetCode,
  presets: readonly StoredPreset[] = storedPresets,
): StoredPreset {
  const found = presets.find((preset) => preset.code === code);
  if (!found) throw new Error(`No preset ${code}`);
  return found;
}

/** The nearest value, from the preset itself up to its parents. */
function inherited<Value>(
  code: PresetCode,
  read: (own: Own) => Value | undefined,
  fallback: Value,
  presets: readonly StoredPreset[],
): { value: Value; from: PresetCode | null } {
  for (let at: PresetCode | null = code; at; at = presetOf(at, presets).parent) {
    const value = read(presetOf(at, presets).own);
    if (value !== undefined) return { value, from: at };
  }
  return { value: fallback, from: null };
}

export function resolvePreset(
  code: PresetCode,
  presets: readonly StoredPreset[] = storedPresets,
): Preset['resolved'] {
  return {
    modules: record(MODULE_KEYS, (key) => {
      const { value, from } = inherited(code, (own) => own.modules[key], false, presets);
      return { enabled: value, fromPreset: from };
    }),
    flags: record(FLAG_KEYS, (key) => {
      const { value, from } = inherited(
        code,
        (own) => own.flags[key],
        FLAGS[key].default as boolean,
        presets,
      );
      return { enabled: value, fromPreset: from };
    }),
    quotas: record(QUOTA_KEYS, (key) => {
      const { value, from } = inherited<number | null>(
        code,
        (own) => own.quotas[key],
        null,
        presets,
      );
      return { limit: value, fromPreset: from };
    }),
  };
}

type Override = {
  state: 'INHERIT' | 'ON' | 'OFF';
  expiresAt: string | null;
  reason: string | null;
};
export interface Rights {
  preset: PresetCode;
  modules: Partial<Record<ModuleKey, Override>>;
  flags: Partial<Record<FlagKey, Override>>;
  quotas: Partial<Record<QuotaKey, { limit: number | null; expiresAt: string | null } | undefined>>;
  version: number;
}
export type Usage = Record<QuotaKey, number>;

export function viewOf(
  rights: Rights,
  usage: Usage,
  tenantId: string,
  lifecycle: EntitlementSnapshot['lifecycle'],
  presets: readonly StoredPreset[] = storedPresets,
): platform.EntitlementView & { snapshot: EntitlementSnapshot } {
  const resolved = resolvePreset(rights.preset, presets);
  const base = (part: 'modules' | 'flags', key: ModuleKey | FlagKey) => {
    const own = (rights[part] as Partial<Record<string, Override>>)[key];
    const preset = (
      resolved[part] as Record<string, { enabled: boolean; fromPreset: string | null }>
    )[key];
    const overridden = own && own.state !== 'INHERIT';
    return {
      own: own ?? null,
      wanted: overridden ? own.state === 'ON' : (preset?.enabled ?? false),
      layer: overridden
        ? ('OVERRIDE' as const)
        : preset?.fromPreset
          ? ('PRESET' as const)
          : ('DEFAULT' as const),
      fromPreset: overridden ? null : (preset?.fromPreset ?? null),
    };
  };
  const on = (key: ModuleKey): boolean =>
    base('modules', key).wanted &&
    MODULES[key].availability !== 'PLANNED' &&
    MODULES[key].requires.every((needed) => on(needed));
  const modules = record(MODULE_KEYS, (key) => {
    const { own, wanted, layer, fromPreset } = base('modules', key);
    const requires = MODULES[key].requires.filter((needed) => !on(needed));
    const planned = MODULES[key].availability === 'PLANNED';
    return {
      enabled: on(key),
      layer: planned
        ? ('NOT_AVAILABLE' as const)
        : wanted && requires.length
          ? ('DEPENDENCY' as const)
          : layer,
      fromPreset,
      requires: [...requires],
      override: own,
    };
  });
  const flags = record(FLAG_KEYS, (key) => {
    const { own, wanted, layer, fromPreset } = base('flags', key);
    const owner = FLAGS[key].module;
    return {
      enabled: wanted && on(owner),
      layer: wanted && !on(owner) ? ('DEPENDENCY' as const) : layer,
      fromPreset,
      requires: on(owner) ? [] : [owner],
      override: own,
    };
  });
  const quotas = record(QUOTA_KEYS, (key) => {
    const own = rights.quotas[key];
    const { limit, fromPreset } = resolved.quotas[key];
    return {
      limit: own ? own.limit : limit,
      layer: own ? ('OVERRIDE' as const) : fromPreset ? ('PRESET' as const) : ('DEFAULT' as const),
      fromPreset: own ? null : fromPreset,
      used: usage[key],
      override: own ?? null,
    };
  });
  return {
    presetCode: rights.preset,
    modules,
    flags,
    quotas,
    snapshot: {
      tenantId,
      version: rights.version,
      revision: `${rights.version}.0`,
      lifecycle,
      preset: rights.preset,
      modules: record(MODULE_KEYS, (key) => modules[key].enabled),
      flags: record(FLAG_KEYS, (key) => flags[key].enabled),
      quotas: record(QUOTA_KEYS, (key) => quotas[key].limit),
      resolvedAt: new Date().toISOString(),
    },
  };
}

export type Change = z.output<typeof platform.entitlementChange>;

export function withChange(rights: Rights, change: Change, reason: string | null): Rights {
  const next = structuredClone(rights);
  if (change.preset) next.preset = change.preset;
  for (const part of ['modules', 'flags'] as const) {
    const target = next[part] as Partial<Record<string, Override>>;
    for (const [key, value] of Object.entries(change[part])) {
      if (value.state === 'INHERIT') target[key] = undefined;
      else target[key] = { ...value, reason };
    }
  }
  for (const [key, value] of Object.entries(change.quotas)) {
    if (value === 'INHERIT') next.quotas[key as QuotaKey] = undefined;
    else next.quotas[key as QuotaKey] = value;
  }
  return next;
}

/** What the modules would answer: here, a tour that is still open, and lots with stock. */
export function preflight(turnedOff: readonly string[], openTours: number): PreflightResult {
  const has = (key: string) => turnedOff.includes(key);
  return {
    blockers:
      has('cash_van_dsd') && openTours > 0
        ? [{ module: 'cash_van_dsd', code: 'preflight.cash_van_dsd.open_tour', count: openTours }]
        : [],
    warnings: has('batch_fefo')
      ? [{ module: 'batch_fefo', code: 'preflight.batch_fefo.lots_in_stock', count: 214 }]
      : [],
  };
}

export function compare(before: EntitlementSnapshot, after: EntitlementSnapshot) {
  const switches = (on: boolean) => [
    ...MODULE_KEYS.filter(
      (key) => before.modules[key] !== after.modules[key] && after.modules[key] === on,
    ),
    // A flag that follows its module says nothing more than the module does.
    ...FLAG_KEYS.filter(
      (key) =>
        before.flags[key] !== after.flags[key] &&
        after.flags[key] === on &&
        before.modules[FLAGS[key].module] === after.modules[FLAGS[key].module],
    ),
  ];
  return {
    turnedOn: switches(true),
    turnedOff: switches(false),
    quotasChanged: QUOTA_KEYS.filter((key) => before.quotas[key] !== after.quotas[key]).map(
      (quota) => ({
        quota,
        before: before.quotas[quota],
        after: after.quotas[quota],
      }),
    ),
  };
}

export function presetsList(tenants: readonly { rights: Rights | null }[]): Preset[] {
  const inherits = (code: PresetCode, from: PresetCode): boolean => {
    if (code === from) return true;
    const { parent } = presetOf(code);
    return parent !== null && inherits(parent, from);
  };
  const names: Record<PresetCode, [string, string]> = {
    GROSSISTE_ESSENTIEL: ['Essentiel', 'الأساسية'],
    GROSSISTE_PRO: ['Pro', 'المحترف'],
    DISTRIBUTEUR_CASHVAN: ['Cash van', 'البيع المتنقل'],
    ENTERPRISE_SUR_MESURE: ['Sur mesure', 'حسب الطلب'],
  };
  return PRESET_CODES.map((code) => ({
    ...presetOf(code),
    nameFr: names[code][0],
    nameAr: names[code][1],
    resolved: resolvePreset(code),
    tenantCount: tenants.filter(({ rights }) => rights && inherits(rights.preset, code)).length,
    version: 1,
  }));
}
