import type { PermissionDefinition, RoleGrants } from './definition.js';

export const vansPermissions = {} as const satisfies Record<string, PermissionDefinition>;

export const vansRoles: RoleGrants<typeof vansPermissions> = {};
