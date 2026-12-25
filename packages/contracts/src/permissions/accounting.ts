import type { PermissionDefinition, RoleGrants } from './definition.js';

export const accountingPermissions = {} as const satisfies Record<string, PermissionDefinition>;

export const accountingRoles: RoleGrants<typeof accountingPermissions> = {};
