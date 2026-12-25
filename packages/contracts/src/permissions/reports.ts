import type { PermissionDefinition, RoleGrants } from './definition.js';

export const reportsPermissions = {
  'owner.dashboard.read': {
    module: 'owner_alerts',
    fr: 'Voir le tableau de bord du propriétaire',
    ar: 'عرض لوحة المالك',
  },
  'owner.alert.read': {
    module: 'owner_alerts',
    fr: 'Voir les alertes et les résumés du soir',
    ar: 'عرض التنبيهات وملخصات المساء',
  },
  'owner.alert.manage': {
    module: 'owner_alerts',
    fr: 'Choisir les alertes et qui les reçoit',
    ar: 'اختيار التنبيهات ومن يستقبلها',
    sensitive: true,
  },
} as const satisfies Record<string, PermissionDefinition>;

export const reportsRoles: RoleGrants<typeof reportsPermissions> = {
  MANAGER: ['owner.dashboard.read', 'owner.alert.read'],
};
