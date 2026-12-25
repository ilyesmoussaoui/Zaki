import type { PermissionDefinition, RoleGrants } from './definition.js';

export const reportsPermissions = {
  'reports.sales.read': {
    module: 'wholesale_core',
    fr: 'Voir le chiffre d’affaires et les rapports de ventes',
    ar: 'عرض رقم الأعمال وتقارير المبيعات',
  },
} as const satisfies Record<string, PermissionDefinition>;

export const reportsRoles: RoleGrants<typeof reportsPermissions> = {
  MANAGER: ['reports.sales.read'],
  ACCOUNTANT: ['reports.sales.read'],
};
