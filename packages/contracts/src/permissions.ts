import { corePermissions, coreRoles } from './permissions/core.js';
import { salesPermissions, salesRoles } from './permissions/sales.js';
import { catalogPermissions, catalogRoles } from './permissions/catalog.js';
import { inventoryPermissions, inventoryRoles } from './permissions/inventory.js';
import { purchasingPermissions, purchasingRoles } from './permissions/purchasing.js';
import { importsPermissions, importsRoles } from './permissions/imports.js';
import { treasuryPermissions, treasuryRoles } from './permissions/treasury.js';
import { commissionPermissions, commissionRoles } from './permissions/commissions.js';
import { fiscalPermissions, fiscalRoles } from './permissions/fiscal.js';
import { printingPermissions, printingRoles } from './permissions/printing.js';
import { payrollPermissions, payrollRoles } from './permissions/payroll.js';
import { accountingPermissions, accountingRoles } from './permissions/accounting.js';
import { vansPermissions, vansRoles } from './permissions/vans.js';
import { reportsPermissions, reportsRoles } from './permissions/reports.js';
import { portalPermissions, portalRoles } from './permissions/portal.js';
import type { SystemRoleCode } from './permissions/definition.js';

export type { PermissionDefinition, SystemRoleCode } from './permissions/definition.js';

/**
 * One file per area. The `permissions` table is brought up to date from this list each time
 * the migrations run, so a new key needs no migration.
 */
export const PERMISSIONS = {
  ...corePermissions,
  ...salesPermissions,
  ...catalogPermissions,
  ...inventoryPermissions,
  ...purchasingPermissions,
  ...importsPermissions,
  ...treasuryPermissions,
  ...commissionPermissions,
  ...fiscalPermissions,
  ...printingPermissions,
  ...payrollPermissions,
  ...accountingPermissions,
  ...vansPermissions,
  ...reportsPermissions,
  ...portalPermissions,
} as const;
export type PermissionKey = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as [PermissionKey, ...PermissionKey[]];

export interface RoleDefinition {
  readonly fr: string;
  readonly ar: string;
  readonly permissions: readonly PermissionKey[] | 'ALL';
}

const granted = (code: Exclude<SystemRoleCode, 'OWNER'>): readonly PermissionKey[] => [
  ...(coreRoles[code] ?? []),
  ...(salesRoles[code] ?? []),
  ...(catalogRoles[code] ?? []),
  ...(inventoryRoles[code] ?? []),
  ...(purchasingRoles[code] ?? []),
  ...(importsRoles[code] ?? []),
  ...(treasuryRoles[code] ?? []),
  ...(commissionRoles[code] ?? []),
  ...(fiscalRoles[code] ?? []),
  ...(printingRoles[code] ?? []),
  ...(payrollRoles[code] ?? []),
  ...(accountingRoles[code] ?? []),
  ...(vansRoles[code] ?? []),
  ...(reportsRoles[code] ?? []),
  ...(portalRoles[code] ?? []),
];

/** Created with each tenant. They can be copied, not deleted. */
export const SYSTEM_ROLES: Readonly<Record<SystemRoleCode, RoleDefinition>> = {
  OWNER: { fr: 'Propriétaire', ar: 'المالك', permissions: 'ALL' },
  MANAGER: { fr: 'Gérant', ar: 'المسير', permissions: granted('MANAGER') },
  SALES: { fr: 'Vendeur', ar: 'البائع', permissions: granted('SALES') },
  CASHIER: { fr: 'Caissier', ar: 'أمين الصندوق', permissions: granted('CASHIER') },
  STOREKEEPER: { fr: 'Magasinier', ar: 'أمين المخزن', permissions: granted('STOREKEEPER') },
  DRIVER: { fr: 'Chauffeur livreur', ar: 'السائق الموزع', permissions: granted('DRIVER') },
  ACCOUNTANT: { fr: 'Comptable', ar: 'المحاسب', permissions: granted('ACCOUNTANT') },
};
