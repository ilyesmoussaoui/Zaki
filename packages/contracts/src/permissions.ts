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
    ],
  },
  SALES: {
    fr: 'Vendeur',
    ar: 'البائع',
    permissions: [
      'company.dossier.read',
      'catalog.product.read',
      'catalog.price.read',
      'inventory.stock.read',
    ],
  },
  CASHIER: {
    fr: 'Caissier',
    ar: 'أمين الصندوق',
    permissions: [
      'company.dossier.read',
      'catalog.product.read',
      'catalog.price.read',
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
    ],
  },
  STOREKEEPER: {
    fr: 'Magasinier',
    ar: 'أمين المخزن',
    permissions: [
      'company.dossier.read',
      'catalog.product.read',
      'inventory.stock.read',
      'inventory.count.manage',
      'inventory.transfer.manage',
    ],
  },
  DRIVER: {
    fr: 'Chauffeur livreur',
    ar: 'السائق الموزع',
    permissions: ['company.dossier.read', 'catalog.product.read', 'catalog.price.read'],
  },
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
      'catalog.product.read',
      'catalog.price.read',
      'inventory.stock.read',
      'inventory.cost.read',
      'purchasing.supplier.read',
      'purchasing.document.read',
      'treasury.account.read',
      'treasury.payment.read',
      'treasury.expense.read',
      'treasury.check.read',
      'treasury.closing.read',
      'treasury.payment.allocate',
      'treasury.schedule.manage',
      'treasury.expense_category.manage',
    ],
  },
} as const satisfies Record<string, RoleDefinition>;
export type SystemRoleCode = keyof typeof SYSTEM_ROLES;
