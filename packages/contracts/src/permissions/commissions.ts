import type { PermissionDefinition, RoleGrants } from './definition.js';

export const commissionPermissions = {
  'commissions.plan.read': {
    module: 'sales_commissions',
    fr: 'Voir les barèmes de commission',
    ar: 'عرض سلالم العمولات',
  },
  'commissions.plan.manage': {
    module: 'sales_commissions',
    fr: 'Gérer les barèmes de commission',
    ar: 'إدارة سلالم العمولات',
    sensitive: true,
  },
  'commissions.statement.read': {
    module: 'sales_commissions',
    fr: 'Voir les commissions de tous les vendeurs',
    ar: 'عرض عمولات كل البائعين',
    sensitive: true,
  },
  'commissions.statement.validate': {
    module: 'sales_commissions',
    fr: 'Valider les commissions du mois',
    ar: 'المصادقة على عمولات الشهر',
    sensitive: true,
  },
  'commissions.statement.pay': {
    module: 'sales_commissions',
    fr: 'Payer les commissions',
    ar: 'دفع العمولات',
    sensitive: true,
  },
  'commissions.own.read': {
    module: 'sales_commissions',
    fr: 'Voir ses propres commissions',
    ar: 'عرض عمولاته الشخصية',
  },
} as const satisfies Record<string, PermissionDefinition>;

export const commissionRoles: RoleGrants<typeof commissionPermissions> = {
  MANAGER: [
    'commissions.plan.read',
    'commissions.plan.manage',
    'commissions.statement.read',
    'commissions.statement.validate',
    'commissions.statement.pay',
    'commissions.own.read',
  ],
  SALES: ['commissions.own.read'],
  DRIVER: ['commissions.own.read'],
  ACCOUNTANT: ['commissions.plan.read', 'commissions.statement.read'],
};
