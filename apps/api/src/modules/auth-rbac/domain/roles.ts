import { PERMISSION_KEYS, SYSTEM_ROLES, type SystemRoleCode } from '@zaki/contracts';
import { Access, type RoleGrant } from './access.js';

export function isSystemRoleCode(code: string): code is SystemRoleCode {
  return Object.hasOwn(SYSTEM_ROLES, code);
}

/**
 * System roles take their permissions from the release and not from the database, so an update
 * that adds a permission reaches every tenant without a data migration.
 */
export function systemRolePermissions(code: SystemRoleCode): readonly string[] {
  const { permissions } = SYSTEM_ROLES[code];
  return permissions === 'ALL' ? PERMISSION_KEYS : permissions;
}

export interface StoredRole {
  readonly code: string;
  readonly isSystem: boolean;
  readonly rolePermissions: readonly { permissionKey: string; effect: 'ALLOW' | 'DENY' }[];
}

export function grantOf(role: StoredRole, dossierId: string | null): RoleGrant {
  if (role.isSystem && isSystemRoleCode(role.code)) {
    return { dossierId, allow: new Set(systemRolePermissions(role.code)), deny: new Set() };
  }
  const keys = (effect: 'ALLOW' | 'DENY') =>
    new Set(role.rolePermissions.filter((p) => p.effect === effect).map((p) => p.permissionKey));
  return { dossierId, allow: keys('ALLOW'), deny: keys('DENY') };
}

/** Whoever holds the owner role for the whole tenant is an owner. There is no other way. */
export function accessOf(
  assignments: readonly { readonly scopeDossierId: string | null; readonly role: StoredRole }[],
): Access {
  const isOwner = assignments.some(
    (a) => a.role.isSystem && a.role.code === 'OWNER' && a.scopeDossierId === null,
  );
  return new Access(
    isOwner,
    assignments.map((a) => grantOf(a.role, a.scopeDossierId)),
  );
}
