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
  'sales.margin.read': {
    module: 'wholesale_core',
    fr: 'Voir le coût et la marge des ventes',
    ar: 'عرض التكلفة وهامش الربح في المبيعات',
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
      'auth.user.read',
      'auth.role.read',
      'company.dossier.read',
      'audit.log.read',
      'sales.client.read',
      'sales.client.manage',
      'sales.client.credit',
      'sales.client.verify',
      'sales.receivable.read',
      'sales.document.read',
      'sales.document.draft',
      'sales.document.validate',
      'sales.credit_note.create',
      'sales.margin.read',
      'sales.price.override',
      'sales.margin.override',
      'sales.credit_limit.override',
    ],
  },
  SALES: { fr: 'Vendeur', ar: 'البائع', permissions: ['company.dossier.read'] },
  CASHIER: { fr: 'Caissier', ar: 'أمين الصندوق', permissions: ['company.dossier.read'] },
  STOREKEEPER: { fr: 'Magasinier', ar: 'أمين المخزن', permissions: ['company.dossier.read'] },
  DRIVER: { fr: 'Chauffeur livreur', ar: 'السائق الموزع', permissions: ['company.dossier.read'] },
  ACCOUNTANT: {
    fr: 'Comptable',
    ar: 'المحاسب',
    permissions: [
      'company.dossier.read',
      'audit.log.read',
      'sales.client.read',
      'sales.client.manage',
      'sales.receivable.read',
      'sales.document.read',
      'sales.document.draft',
      'sales.document.validate',
      'sales.client.read',
      'sales.receivable.read',
      'sales.document.read',
      'sales.client.read',
      'sales.document.read',
      'sales.client.read',
      'sales.client.read',
      'sales.client.verify',
      'sales.receivable.read',
      'sales.document.read',
      'sales.margin.read',
    ],
  },
} as const satisfies Record<string, RoleDefinition>;
export type SystemRoleCode = keyof typeof SYSTEM_ROLES;
