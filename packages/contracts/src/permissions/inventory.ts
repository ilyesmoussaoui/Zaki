import type { PermissionDefinition, RoleGrants } from './definition.js';

export const inventoryPermissions = {
  'inventory.stock.read': { module: 'wholesale_core', fr: 'Voir le stock', ar: 'عرض المخزون' },
  'inventory.cost.read': {
    module: 'wholesale_core',
    fr: "Voir les prix d'achat, le PMP et les marges",
    ar: 'عرض أسعار الشراء ومتوسط التكلفة والهوامش',
    sensitive: true,
  },
  'inventory.stock.adjust': {
    module: 'wholesale_core',
    fr: 'Corriger le stock et déclarer une perte',
    ar: 'تصحيح المخزون والتصريح بالخسائر',
    sensitive: true,
  },
  'inventory.warehouse.manage': {
    module: 'wholesale_core',
    fr: 'Gérer les dépôts',
    ar: 'إدارة المستودعات',
  },
  'inventory.count.manage': {
    module: 'wholesale_core',
    fr: 'Saisir un inventaire',
    ar: 'إدخال الجرد',
  },
  'inventory.count.validate': {
    module: 'wholesale_core',
    fr: 'Valider un inventaire',
    ar: 'اعتماد الجرد',
    sensitive: true,
  },
  'inventory.transfer.manage': {
    module: 'multi_warehouse',
    fr: 'Expédier et recevoir les transferts',
    ar: 'إرسال التحويلات واستلامها',
  },
} as const satisfies Record<string, PermissionDefinition>;

export const inventoryRoles: RoleGrants<typeof inventoryPermissions> = {
  MANAGER: [
    'inventory.stock.read',
    'inventory.cost.read',
    'inventory.stock.adjust',
    'inventory.warehouse.manage',
    'inventory.count.manage',
    'inventory.count.validate',
    'inventory.transfer.manage',
  ],
  SALES: ['inventory.stock.read'],
  STOREKEEPER: ['inventory.stock.read', 'inventory.count.manage', 'inventory.transfer.manage'],
  ACCOUNTANT: ['inventory.stock.read', 'inventory.cost.read'],
};
