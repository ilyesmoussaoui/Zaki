import type { PermissionDefinition, RoleGrants } from './definition.js';

export const salesPermissions = {
  'sales.client.read': { module: 'wholesale_core', fr: 'Voir les clients', ar: 'عرض الزبائن' },
  'sales.client.manage': {
    module: 'wholesale_core',
    fr: 'Créer et modifier les clients',
    ar: 'إضافة الزبائن وتعديلهم',
  },
  'sales.client.credit': {
    module: 'wholesale_core',
    fr: 'Fixer le plafond de crédit et bloquer un client',
    ar: 'تحديد سقف الائتمان وحظر الزبون',
    sensitive: true,
  },
  'sales.client.verify': {
    module: 'wholesale_core',
    fr: 'Enregistrer la vérification du RC et du NIF',
    ar: 'تسجيل التحقق من السجل التجاري والرقم الجبائي',
  },
  'sales.rep.read': {
    module: 'wholesale_core',
    fr: 'Voir les vendeurs et les chauffeurs',
    ar: 'عرض البائعين والسائقين',
  },
  'sales.rep.manage': {
    module: 'wholesale_core',
    fr: 'Gérer les vendeurs et les chauffeurs',
    ar: 'إدارة البائعين والسائقين',
  },
  'sales.receivable.read': {
    module: 'wholesale_core',
    fr: 'Voir les créances et les relevés des clients',
    ar: 'عرض ديون الزبائن وكشوف حساباتهم',
  },
  'sales.document.read': {
    module: 'wholesale_core',
    fr: 'Voir les documents de vente',
    ar: 'عرض وثائق البيع',
  },
  'sales.document.draft': {
    module: 'wholesale_core',
    fr: 'Préparer les documents de vente',
    ar: 'تحضير وثائق البيع',
  },
  'sales.document.validate': {
    module: 'wholesale_core',
    fr: 'Valider les documents de vente',
    ar: 'المصادقة على وثائق البيع',
  },
  'sales.credit_note.create': {
    module: 'wholesale_core',
    fr: 'Établir un avoir ou annuler une facture',
    ar: 'إعداد إشعار دائن أو إلغاء فاتورة',
    sensitive: true,
  },
  'sales.price.override': {
    module: 'wholesale_core',
    fr: 'Vendre à un autre prix que le tarif',
    ar: 'البيع بسعر مخالف للتعريفة',
    sensitive: true,
    approvable: true,
  },
  'sales.margin.override': {
    module: 'wholesale_core',
    fr: 'Vendre sous la marge minimale',
    ar: 'البيع بأقل من الهامش الأدنى',
    sensitive: true,
    approvable: true,
  },
  'sales.credit_limit.override': {
    module: 'wholesale_core',
    fr: 'Vendre au-delà du plafond de crédit',
    ar: 'البيع فوق سقف الائتمان',
    sensitive: true,
    approvable: true,
  },
} as const satisfies Record<string, PermissionDefinition>;

export const salesRoles: RoleGrants<typeof salesPermissions> = {
  MANAGER: [
    'sales.client.read',
    'sales.client.manage',
    'sales.client.credit',
    'sales.client.verify',
    'sales.rep.read',
    'sales.rep.manage',
    'sales.receivable.read',
    'sales.document.read',
    'sales.document.draft',
    'sales.document.validate',
    'sales.credit_note.create',
    'sales.price.override',
    'sales.margin.override',
    'sales.credit_limit.override',
  ],
  SALES: [
    'sales.client.read',
    'sales.rep.read',
    'sales.client.manage',
    'sales.receivable.read',
    'sales.document.read',
    'sales.document.draft',
    'sales.document.validate',
  ],
  CASHIER: ['sales.client.read', 'sales.rep.read', 'sales.receivable.read', 'sales.document.read'],
  STOREKEEPER: ['sales.client.read', 'sales.rep.read', 'sales.document.read'],
  DRIVER: ['sales.client.read'],
  ACCOUNTANT: [
    'sales.client.read',
    'sales.rep.read',
    'sales.client.verify',
    'sales.receivable.read',
    'sales.document.read',
  ],
};
