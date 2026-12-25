import type { PermissionDefinition, RoleGrants } from './definition.js';

export const catalogPermissions = {
  'catalog.product.read': { module: 'wholesale_core', fr: 'Voir les articles', ar: 'عرض المنتجات' },
  'catalog.product.manage': {
    module: 'wholesale_core',
    fr: 'Créer et modifier les articles',
    ar: 'إنشاء المنتجات وتعديلها',
  },
  'catalog.price.read': {
    module: 'wholesale_core',
    fr: 'Voir les tarifs et promotions',
    ar: 'عرض الأسعار والعروض',
  },
  'catalog.price.manage': {
    module: 'wholesale_core',
    fr: 'Modifier les tarifs et promotions',
    ar: 'تعديل الأسعار والعروض',
    sensitive: true,
  },
} as const satisfies Record<string, PermissionDefinition>;

export const catalogRoles: RoleGrants<typeof catalogPermissions> = {
  MANAGER: [
    'catalog.product.read',
    'catalog.product.manage',
    'catalog.price.read',
    'catalog.price.manage',
  ],
  SALES: ['catalog.product.read', 'catalog.price.read'],
  CASHIER: ['catalog.product.read', 'catalog.price.read'],
  STOREKEEPER: ['catalog.product.read'],
  DRIVER: ['catalog.product.read', 'catalog.price.read'],
  ACCOUNTANT: ['catalog.product.read', 'catalog.price.read'],
};
