import type { PermissionDefinition, RoleGrants } from './definition.js';

export const payrollPermissions = {} as const satisfies Record<string, PermissionDefinition>;

export const payrollRoles: RoleGrants<typeof payrollPermissions> = {};
