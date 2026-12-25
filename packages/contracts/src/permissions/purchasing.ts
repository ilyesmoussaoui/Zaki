import type { PermissionDefinition, RoleGrants } from './definition.js';

export const purchasingPermissions = {
  'purchasing.supplier.read': {
    module: 'wholesale_core',
    fr: 'Voir les fournisseurs et leur solde',
    ar: 'عرض الموردين وأرصدتهم',
  },
  'purchasing.supplier.manage': {
    module: 'wholesale_core',
    fr: 'Créer et modifier les fournisseurs',
    ar: 'إنشاء الموردين وتعديلهم',
  },
  'purchasing.document.read': {
    module: 'wholesale_core',
    fr: 'Voir les achats',
    ar: 'عرض المشتريات',
  },
  'purchasing.document.write': {
    module: 'wholesale_core',
    fr: 'Préparer les achats',
    ar: 'تحضير المشتريات',
  },
  'purchasing.document.validate': {
    module: 'wholesale_core',
    fr: 'Valider les achats',
    ar: 'اعتماد المشتريات',
    sensitive: true,
  },
} as const satisfies Record<string, PermissionDefinition>;

export const purchasingRoles: RoleGrants<typeof purchasingPermissions> = {
  MANAGER: [
    'purchasing.supplier.read',
    'purchasing.supplier.manage',
    'purchasing.document.read',
    'purchasing.document.write',
    'purchasing.document.validate',
  ],
  ACCOUNTANT: ['purchasing.supplier.read', 'purchasing.document.read'],
};
