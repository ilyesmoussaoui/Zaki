import type { Gate } from './entitlements.js';
import type { ModuleKey } from './registry.js';

export interface PermissionDefinition {
  readonly module: ModuleKey;
  readonly fr: string;
  readonly ar: string;
  /** Shown with a warning in the role editor, and always logged. */
  readonly sensitive?: true;
  /** A supervisor who holds it may lend it for one action, with a PIN. */
  readonly approvable?: true;
  /** Hidden from the role editor while closed. The module is always checked too. */
  readonly gate?: Gate;
}

/** Each phase adds its own keys, with a migration that seeds the `permissions` table. */
export const PERMISSIONS = {
  'auth.user.read': { module: 'wholesale_core', fr: 'Voir les utilisateurs', ar: 'عرض المستخدمين' },
  'auth.user.manage': {
    module: 'wholesale_core',
    fr: 'Gérer les utilisateurs',
    ar: 'إدارة المستخدمين',
    sensitive: true,
  },
  'auth.role.read': { module: 'wholesale_core', fr: 'Voir les rôles', ar: 'عرض الأدوار' },
  'auth.role.manage': {
    module: 'wholesale_core',
    fr: 'Gérer les rôles',
    ar: 'إدارة الأدوار',
    sensitive: true,
  },
  'company.dossier.read': {
    module: 'wholesale_core',
    fr: 'Voir les informations de la société',
    ar: 'عرض معلومات الشركة',
  },
  'company.dossier.manage': {
    module: 'wholesale_core',
    fr: 'Modifier les informations de la société',
    ar: 'تعديل معلومات الشركة',
    sensitive: true,
  },
  'audit.log.read': {
    module: 'wholesale_core',
    fr: "Consulter le journal d'audit",
    ar: 'الاطلاع على سجل التدقيق',
  },
} as const satisfies Record<string, PermissionDefinition>;
export type PermissionKey = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as [PermissionKey, ...PermissionKey[]];

export interface RoleDefinition {
  readonly fr: string;
  readonly ar: string;
  readonly permissions: readonly PermissionKey[] | 'ALL';
}

/** Created with each tenant. They can be copied, not deleted. */
export const SYSTEM_ROLES = {
  OWNER: { fr: 'Propriétaire', ar: 'المالك', permissions: 'ALL' },
  MANAGER: {
    fr: 'Gérant',
    ar: 'المسير',
    permissions: ['auth.user.read', 'auth.role.read', 'company.dossier.read', 'audit.log.read'],
  },
  SALES: { fr: 'Vendeur', ar: 'البائع', permissions: ['company.dossier.read'] },
  CASHIER: { fr: 'Caissier', ar: 'أمين الصندوق', permissions: ['company.dossier.read'] },
  STOREKEEPER: { fr: 'Magasinier', ar: 'أمين المخزن', permissions: ['company.dossier.read'] },
  DRIVER: { fr: 'Chauffeur livreur', ar: 'السائق الموزع', permissions: ['company.dossier.read'] },
  ACCOUNTANT: {
    fr: 'Comptable',
    ar: 'المحاسب',
    permissions: ['company.dossier.read', 'audit.log.read'],
  },
} as const satisfies Record<string, RoleDefinition>;
export type SystemRoleCode = keyof typeof SYSTEM_ROLES;
