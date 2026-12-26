import type { ModuleKey, PresetCode } from '@zaki/contracts';
import { resolve, type PresetLayer, type ResolutionInputs } from '../domain/resolve.js';
import type { PublishedSnapshot } from '../domain/snapshot.js';

export const TENANT = '0197a000-0000-7000-8000-000000000001';
export const NOW = new Date('2027-01-04T08:00:00.000Z');
export const daysAfter = (date: Date, days: number): Date =>
  new Date(date.getTime() + days * 86_400_000);

const on = (...keys: ModuleKey[]) =>
  Object.fromEntries(keys.map((key) => [key, true])) as Partial<Record<ModuleKey, boolean>>;

/** The four presets of contracts.md, section 9. The integration test compares them to the seed. */
export const PRESETS = {
  GROSSISTE_ESSENTIEL: {
    code: 'GROSSISTE_ESSENTIEL',
    modules: on('wholesale_core'),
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
  GROSSISTE_PRO: {
    code: 'GROSSISTE_PRO',
    modules: on('multi_warehouse', 'batch_fefo', 'packaging_deposits', 'owner_alerts'),
    flags: { enable_check_portfolio: true },
    quotas: {
      max_users: 10,
      max_warehouses: 5,
      max_cash_vans: 0,
      max_monthly_invoices: 5000,
      max_dossiers: 1,
      storage_mb: 10240,
    },
  },
  DISTRIBUTEUR_CASHVAN: {
    code: 'DISTRIBUTEUR_CASHVAN',
    modules: on('cash_van_dsd', 'sales_commissions'),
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
  ENTERPRISE_SUR_MESURE: {
    code: 'ENTERPRISE_SUR_MESURE',
    modules: on('import_d10', 'payroll_hr', 'scf_accounting', 'b2b_order_portal'),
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
} satisfies Record<PresetCode, PresetLayer>;

export const CHAIN = Object.values(PRESETS) as PresetLayer[];

export function inputs(
  preset: PresetCode,
  changes: Partial<ResolutionInputs> = {},
): ResolutionInputs {
  const depth = CHAIN.findIndex((layer) => layer.code === preset);
  return {
    status: 'ACTIVE',
    presets: CHAIN.slice(0, depth + 1),
    modules: {},
    flags: {},
    quotas: {},
    ...changes,
  };
}

export function published(
  preset: PresetCode,
  changes: Partial<ResolutionInputs> = {},
  identity: { version?: number; tenantId?: string; at?: Date } = {},
): PublishedSnapshot {
  const at = identity.at ?? NOW;
  const { snapshot: resolved } = resolve(inputs(preset, changes), at);
  if (!resolved.lifecycle) throw new Error('A prospect has no snapshot');
  return {
    ...resolved,
    lifecycle: resolved.lifecycle,
    tenantId: identity.tenantId ?? TENANT,
    version: identity.version ?? 1,
    resolvedAt: at,
  };
}
