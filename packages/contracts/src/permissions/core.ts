import type { PermissionDefinition, RoleGrants } from './definition.js';

export const corePermissions = {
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

export const coreRoles: RoleGrants<typeof corePermissions> = {
  MANAGER: ['auth.user.read', 'auth.role.read', 'company.dossier.read', 'audit.log.read'],
  SALES: ['company.dossier.read'],
  CASHIER: ['company.dossier.read'],
  STOREKEEPER: ['company.dossier.read'],
  DRIVER: ['company.dossier.read'],
  ACCOUNTANT: ['company.dossier.read', 'audit.log.read'],
};
