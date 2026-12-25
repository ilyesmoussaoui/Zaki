import type { PermissionDefinition, RoleGrants } from './definition.js';

export const fiscalPermissions = {} as const satisfies Record<string, PermissionDefinition>;

export const fiscalRoles: RoleGrants<typeof fiscalPermissions> = {};
