import type { PermissionDefinition, RoleGrants } from './definition.js';

export const reportsPermissions = {} as const satisfies Record<string, PermissionDefinition>;

export const reportsRoles: RoleGrants<typeof reportsPermissions> = {};
