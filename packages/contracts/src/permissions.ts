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
  // Catalogue, stock and purchasing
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
    permissions: [
      'catalog.product.read',
      'catalog.product.manage',
      'catalog.price.read',
      'catalog.price.manage',
      'inventory.stock.read',
      'inventory.cost.read',
      'inventory.stock.adjust',
      'inventory.warehouse.manage',
      'inventory.count.manage',
      'inventory.count.validate',
      'inventory.transfer.manage',
      'purchasing.supplier.read',
      'purchasing.supplier.manage',
      'purchasing.document.read',
      'purchasing.document.write',
      'purchasing.document.validate',
      'auth.user.read',
      'auth.role.read',
      'company.dossier.read',
      'audit.log.read',
    ],
  },
  SALES: {
    fr: 'Vendeur',
    ar: 'البائع',
    permissions: [
      'catalog.product.read',
      'catalog.price.read',
      'inventory.stock.read',
      'company.dossier.read',
    ],
  },
  CASHIER: {
    fr: 'Caissier',
    ar: 'أمين الصندوق',
    permissions: ['catalog.product.read', 'catalog.price.read', 'company.dossier.read'],
  },
  STOREKEEPER: {
    fr: 'Magasinier',
    ar: 'أمين المخزن',
    permissions: [
      'catalog.product.read',
      'inventory.stock.read',
      'inventory.count.manage',
      'inventory.transfer.manage',
      'company.dossier.read',
    ],
  },
  DRIVER: {
    fr: 'Chauffeur livreur',
    ar: 'السائق الموزع',
    permissions: ['catalog.product.read', 'catalog.price.read', 'company.dossier.read'],
  },
  ACCOUNTANT: {
    fr: 'Comptable',
    ar: 'المحاسب',
    permissions: [
      'catalog.product.read',
      'catalog.price.read',
      'inventory.stock.read',
      'inventory.cost.read',
      'purchasing.supplier.read',
      'purchasing.document.read',
      'company.dossier.read',
      'audit.log.read',
    ],
  },
} as const satisfies Record<string, RoleDefinition>;
export type SystemRoleCode = keyof typeof SYSTEM_ROLES;
