import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { Prisma, type PlatformTx, type TenantTx } from '../../platform/database/index.js';
import { Access } from './domain/access.js';
import { accessOf } from './domain/roles.js';

export type RoleAssignment = z.output<typeof api.roleAssignment>;

const withRoles = {
  userRoles: {
    select: {
      roleId: true,
      scopeDossierId: true,
      role: {
        select: {
          code: true,
          isSystem: true,
          rolePermissions: { select: { permissionKey: true, effect: true } },
        },
      },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.UserInclude;

export type UserRow = Prisma.UserGetPayload<{ include: typeof withRoles }>;

export const canSignIn = (user: { status: string }): boolean =>
  user.status === 'ACTIVE' || user.status === 'INVITED';

// Users -------------------------------------------------------------------------------

export const findUser = (tx: TenantTx, id: string): Promise<UserRow | null> =>
  tx.user.findFirst({ where: { id }, include: withRoles });

export const findUserByName = (tx: TenantTx, username: string): Promise<UserRow | null> =>
  tx.user.findFirst({ where: { username }, include: withRoles });

export const listUsers = (
  tx: TenantTx,
  page: { after: string | null; take: number; search: string | undefined },
): Promise<UserRow[]> =>
  tx.user.findMany({
    where: {
      ...(page.after === null ? {} : { username: { gt: page.after } }),
      ...(page.search
        ? {
            OR: [
              { username: { contains: page.search, mode: 'insensitive' } },
              { fullName: { contains: page.search, mode: 'insensitive' } },
              { fullNameAr: { contains: page.search } },
            ],
          }
        : {}),
    },
    include: withRoles,
    orderBy: { username: 'asc' },
    take: page.take,
  });

/** Users who count against `max_users`: everyone who can sign in. */
export const countActiveUsers = (tx: TenantTx | PlatformTx, tenantId: string): Promise<number> =>
  tx.user.count({ where: { tenantId, status: { in: ['ACTIVE', 'INVITED'] } } });

/** For the other modules, to show who did something. Unknown ids are absent. */
export async function userNames(
  tx: TenantTx,
  ids: Iterable<string | null>,
): Promise<ReadonlyMap<string, string>> {
  const wanted = [...new Set(ids)].filter((id) => id !== null);
  if (wanted.length === 0) return new Map();
  const users = await tx.user.findMany({
    where: { id: { in: wanted } },
    select: { id: true, fullName: true },
  });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

/** False when the row changed since the caller read it. */
export async function updateUser(
  tx: TenantTx,
  where: { id: string; version?: number; passwordHash?: string },
  data: Prisma.UserUncheckedUpdateManyInput,
): Promise<boolean> {
  const { count } = await tx.user.updateMany({
    where,
    data: { ...data, version: { increment: 1 } },
  });
  return count === 1;
}

export async function replaceAssignments(
  tx: TenantTx,
  tenantId: string,
  userId: string,
  roles: readonly RoleAssignment[],
): Promise<void> {
  await tx.userRole.deleteMany({ where: { userId } });
  await tx.userRole.createMany({
    data: roles.map((r) => ({
      tenantId,
      userId,
      roleId: r.roleId,
      scopeDossierId: r.dossierId,
    })),
  });
}

/**
 * The current rights of a user, read in the same transaction as the change they authorise.
 * Someone disabled a moment ago has none.
 */
export async function currentAccess(tx: TenantTx, userId: string): Promise<Access> {
  const user = await findUser(tx, userId);
  return user && canSignIn(user) ? accessOf(user.userRoles) : new Access(false, []);
}

/**
 * Serialises changes to owners. Without it, two owners who disable each other at the same
 * moment would leave a company that nobody can administer.
 */
export async function lockOwners(tx: TenantTx, tenantId: string): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM users WHERE tenant_id = ${tenantId}::uuid AND is_tenant_owner
    ORDER BY id FOR NO KEY UPDATE`;
}

// Roles -------------------------------------------------------------------------------

const roleShape = {
  rolePermissions: { select: { permissionKey: true, effect: true } },
} satisfies Prisma.RoleInclude;
export type RoleRow = Prisma.RoleGetPayload<{ include: typeof roleShape }>;

export const findRole = (tx: TenantTx, id: string): Promise<RoleRow | null> =>
  tx.role.findFirst({ where: { id }, include: roleShape });

export const findRoles = (tx: TenantTx, ids?: readonly string[]): Promise<RoleRow[]> =>
  tx.role.findMany({
    ...(ids ? { where: { id: { in: [...ids] } } } : {}),
    include: roleShape,
    orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });

/** Number of people holding each role. One person may hold a role in several companies. */
export async function countHolders(tx: TenantTx): Promise<Map<string, number>> {
  const pairs = await tx.userRole.groupBy({ by: ['roleId', 'userId'] });
  const holders = new Map<string, number>();
  for (const { roleId } of pairs) holders.set(roleId, (holders.get(roleId) ?? 0) + 1);
  return holders;
}

export async function replacePermissions(
  tx: TenantTx,
  tenantId: string,
  roleId: string,
  keys: readonly string[],
): Promise<void> {
  await tx.rolePermission.deleteMany({ where: { roleId, effect: 'ALLOW' } });
  await tx.rolePermission.createMany({
    data: keys.map((permissionKey) => ({ tenantId, roleId, permissionKey })),
  });
}

// Sessions ----------------------------------------------------------------------------

export const findSession = (tx: TenantTx, tokenHash: string, now: Date) =>
  tx.userSession.findFirst({
    where: { refreshTokenHash: tokenHash, revokedAt: null, expiresAt: { gt: now } },
    include: { user: { include: withRoles } },
  });

export async function revokeSessions(
  tx: TenantTx,
  userId: string,
  now: Date,
  except?: string,
): Promise<void> {
  await tx.userSession.updateMany({
    where: { userId, revokedAt: null, ...(except ? { id: { not: except } } : {}) },
    data: { revokedAt: now },
  });
}

/** Companies in the switcher. Archived ones are consulted from the audit screens only. */
export const listDossiers = (tx: TenantTx) =>
  tx.dossier.findMany({
    where: { archivedAt: null },
    select: { id: true, code: true, legalName: true, legalNameAr: true, isDefault: true },
    orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
  });
export type DossierRow = Awaited<ReturnType<typeof listDossiers>>[number];
