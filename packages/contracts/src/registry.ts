/**
 * The entitlement registry: docs/spec/contracts.md, section 9.
 * Adding a key here, in that table and in a migration is one change.
 */
interface ModuleDefinition {
  readonly requires: readonly string[];
  readonly availability: 'GA' | 'PLANNED';
  readonly core?: true;
}

export const MODULES = {
  wholesale_core: { requires: [], availability: 'GA', core: true },
  multi_warehouse: { requires: ['wholesale_core'], availability: 'GA' },
  batch_fefo: { requires: ['wholesale_core'], availability: 'GA' },
  packaging_deposits: { requires: ['wholesale_core'], availability: 'GA' },
  cash_van_dsd: { requires: ['multi_warehouse'], availability: 'GA' },
  sales_commissions: { requires: ['wholesale_core'], availability: 'GA' },
  owner_alerts: { requires: ['wholesale_core'], availability: 'GA' },
  import_d10: { requires: ['wholesale_core'], availability: 'GA' },
  payroll_hr: { requires: [], availability: 'GA' },
  scf_accounting: { requires: [], availability: 'GA' },
  b2b_order_portal: { requires: ['wholesale_core'], availability: 'GA' },
} as const satisfies Record<string, ModuleDefinition>;
export type ModuleKey = keyof typeof MODULES;
export const MODULE_KEYS = Object.keys(MODULES) as [ModuleKey, ...ModuleKey[]];
/** Announced and shown with its state, but nobody can have it yet. */
export const isPlanned = (key: ModuleKey): boolean => {
  const all: Record<ModuleKey, ModuleDefinition> = MODULES;
  return all[key].availability === 'PLANNED';
};

interface FlagDefinition {
  readonly module: ModuleKey;
  readonly default: boolean;
}

export const FLAGS = {
  allow_negative_stock: { module: 'wholesale_core', default: false },
  hard_block_credit_limit: { module: 'wholesale_core', default: false },
  enforce_pmp_min_margin: { module: 'wholesale_core', default: false },
  require_client_rc_nif_verified: { module: 'wholesale_core', default: false },
  enable_check_portfolio: { module: 'wholesale_core', default: false },
  enable_promo_free_units: { module: 'wholesale_core', default: true },
  enable_custom_fields: { module: 'wholesale_core', default: false },
  enable_custom_print_templates: { module: 'wholesale_core', default: false },
  block_expired_batches: { module: 'batch_fefo', default: true },
  enable_van_direct_invoicing: { module: 'cash_van_dsd', default: false },
  enable_van_gps_tracking: { module: 'cash_van_dsd', default: true },
  enable_auto_scf_posting: { module: 'scf_accounting', default: true },
  enable_accountant_portal: { module: 'scf_accounting', default: true },
  enable_telegram_owner_alerts: { module: 'owner_alerts', default: false },
  enable_whatsapp_owner_alerts: { module: 'owner_alerts', default: false },
} as const satisfies Record<string, FlagDefinition>;
export type FlagKey = keyof typeof FLAGS;
export const FLAG_KEYS = Object.keys(FLAGS) as [FlagKey, ...FlagKey[]];

export const QUOTAS = {
  max_users: { monthly: false },
  max_warehouses: { monthly: false },
  max_cash_vans: { monthly: false },
  max_monthly_invoices: { monthly: true },
  max_dossiers: { monthly: false },
  storage_mb: { monthly: false },
} as const;
export type QuotaKey = keyof typeof QUOTAS;
export const QUOTA_KEYS = Object.keys(QUOTAS) as [QuotaKey, ...QuotaKey[]];

export const PRESET_CODES = [
  'GROSSISTE_ESSENTIEL',
  'GROSSISTE_PRO',
  'DISTRIBUTEUR_CASHVAN',
  'ENTERPRISE_SUR_MESURE',
] as const;
export type PresetCode = (typeof PRESET_CODES)[number];
