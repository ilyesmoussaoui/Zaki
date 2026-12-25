import type { PermissionDefinition, RoleGrants } from './definition.js';

export const printingPermissions = {} as const satisfies Record<string, PermissionDefinition>;

export const printingRoles: RoleGrants<typeof printingPermissions> = {};
