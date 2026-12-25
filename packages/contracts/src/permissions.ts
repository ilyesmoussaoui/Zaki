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

  // Treasury
  'treasury.account.read': {
    module: 'wholesale_core',
    fr: 'Voir les caisses, les banques et leurs soldes',
    ar: 'عرض الصناديق والبنوك وأرصدتها',
  },
  'treasury.account.manage': {
    module: 'wholesale_core',
    fr: 'Gérer les caisses et les comptes bancaires',
    ar: 'إدارة الصناديق والحسابات البنكية',
    sensitive: true,
  },
  'treasury.transfer.create': {
    module: 'wholesale_core',
    fr: 'Transférer des fonds entre caisses et banques',
    ar: 'تحويل الأموال بين الصناديق والبنوك',
  },
  'treasury.payment.read': {
    module: 'wholesale_core',
    fr: 'Voir les règlements',
    ar: 'عرض المدفوعات',
  },
  'treasury.receipt.create': {
    module: 'wholesale_core',
    fr: 'Encaisser les règlements des clients',
    ar: 'تحصيل مدفوعات الزبائن',
  },
  'treasury.supplier_payment.create': {
    module: 'wholesale_core',
    fr: 'Payer les fournisseurs',
    ar: 'الدفع للموردين',
    sensitive: true,
  },
  'treasury.payment.allocate': {
    module: 'wholesale_core',
    fr: 'Affecter les règlements aux factures',
    ar: 'تخصيص المدفوعات للفواتير',
  },
  'treasury.payment.reverse': {
    module: 'wholesale_core',
    fr: 'Annuler un règlement par une écriture inverse',
    ar: 'إلغاء دفعة بقيد عكسي',
    sensitive: true,
  },
  'treasury.refund.create': {
    module: 'wholesale_core',
    fr: 'Rembourser un client',
    ar: 'تسديد مبلغ مسترجع لزبون',
    sensitive: true,
  },
  'treasury.expense.read': {
    module: 'wholesale_core',
    fr: 'Voir les dépenses',
    ar: 'عرض المصاريف',
  },
  'treasury.expense.create': {
    module: 'wholesale_core',
    fr: 'Enregistrer une dépense',
    ar: 'تسجيل مصروف',
  },
  'treasury.expense_category.manage': {
    module: 'wholesale_core',
    fr: 'Gérer les catégories de dépenses',
    ar: 'إدارة أصناف المصاريف',
  },
  'treasury.schedule.manage': {
    module: 'wholesale_core',
    fr: "Gérer l'échéancier des fournisseurs",
    ar: 'إدارة رزنامة الدفع للموردين',
  },
  'treasury.check.read': {
    module: 'wholesale_core',
    fr: 'Voir le portefeuille de chèques et effets',
    ar: 'عرض حافظة الشيكات والسفاتج',
    gate: { module: 'wholesale_core', flag: 'enable_check_portfolio' },
  },
  'treasury.check.manage': {
    module: 'wholesale_core',
    fr: 'Remettre, encaisser et rejeter les chèques',
    ar: 'إيداع الشيكات وتحصيلها ورفضها',
    sensitive: true,
    gate: { module: 'wholesale_core', flag: 'enable_check_portfolio' },
  },
  'treasury.closing.read': {
    module: 'wholesale_core',
    fr: 'Voir les clôtures de caisse',
    ar: 'عرض إقفالات الصندوق',
  },
  'treasury.closing.create': {
    module: 'wholesale_core',
    fr: 'Clôturer la caisse',
    ar: 'إقفال الصندوق',
  },
  'treasury.closing.difference': {
    module: 'wholesale_core',
    fr: 'Accepter un écart de caisse',
    ar: 'قبول فارق في الصندوق',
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
      'treasury.account.read',
      'treasury.account.manage',
      'treasury.transfer.create',
      'treasury.payment.read',
      'treasury.receipt.create',
      'treasury.supplier_payment.create',
      'treasury.payment.allocate',
      'treasury.payment.reverse',
      'treasury.refund.create',
      'treasury.expense.read',
      'treasury.expense.create',
      'treasury.expense_category.manage',
      'treasury.schedule.manage',
      'treasury.check.read',
      'treasury.check.manage',
      'treasury.closing.read',
      'treasury.closing.create',
      'treasury.closing.difference',
      'auth.user.read',
      'auth.role.read',
      'company.dossier.read',
      'audit.log.read',
    ],
  },
  SALES: { fr: 'Vendeur', ar: 'البائع', permissions: ['company.dossier.read'] },
  CASHIER: {
    fr: 'Caissier',
    ar: 'أمين الصندوق',
    permissions: [
      'treasury.account.read',
      'treasury.transfer.create',
      'treasury.payment.read',
      'treasury.receipt.create',
      'treasury.payment.allocate',
      'treasury.expense.read',
      'treasury.expense.create',
      'treasury.check.read',
      'treasury.closing.read',
      'treasury.closing.create',
      'company.dossier.read',
    ],
  },
  STOREKEEPER: { fr: 'Magasinier', ar: 'أمين المخزن', permissions: ['company.dossier.read'] },
  DRIVER: { fr: 'Chauffeur livreur', ar: 'السائق الموزع', permissions: ['company.dossier.read'] },
  ACCOUNTANT: {
    fr: 'Comptable',
    ar: 'المحاسب',
    permissions: [
      'treasury.account.read',
      'treasury.payment.read',
      'treasury.expense.read',
      'treasury.check.read',
      'treasury.closing.read',
      'treasury.payment.allocate',
      'treasury.schedule.manage',
      'treasury.expense_category.manage',
      'company.dossier.read',
      'audit.log.read',
    ],
  },
} as const satisfies Record<string, RoleDefinition>;
export type SystemRoleCode = keyof typeof SYSTEM_ROLES;
