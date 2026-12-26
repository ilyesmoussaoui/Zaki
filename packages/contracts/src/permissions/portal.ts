import type { PermissionDefinition, RoleGrants } from './definition.js';

export const portalPermissions = {
  'portal.access.manage': {
    module: 'b2b_order_portal',
    fr: 'Inviter des clients sur le portail de commande',
    ar: 'دعوة الزبائن إلى بوابة الطلبات',
  },
  'portal.settings.manage': {
    module: 'b2b_order_portal',
    fr: 'Régler le portail de commande',
    ar: 'ضبط بوابة الطلبات',
  },
} as const satisfies Record<string, PermissionDefinition>;

export const portalRoles: RoleGrants<typeof portalPermissions> = {
  MANAGER: ['portal.access.manage', 'portal.settings.manage'],
  SALES: ['portal.access.manage'],
};
