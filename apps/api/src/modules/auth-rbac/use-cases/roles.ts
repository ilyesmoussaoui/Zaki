import { isOpen, type api, type PermissionKey } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, type TenantContext } from '../../../platform/kernel/index.js';
import type { Access } from '../domain/access.js';
import { grantOf, isSystemRoleCode } from '../domain/roles.js';
import { invalidField, onConstraint } from '../failures.js';
import type { AuthDeps } from '../ports.js';
import * as repo from '../repository.js';
import { requireEverywhere } from './users.js';

type Role = z.input<typeof api.role>;
type CreateInput = z.output<typeof api.roles.create.body>;
type UpdateInput = z.output<typeof api.roles.update.body>;

/** Permissions of a module that is off do not exist for this tenant. */
function openPermissions(deps: AuthDeps, ctx: TenantContext): PermissionKey[] {
  return (Object.keys(deps.permissions) as PermissionKey[]).filter((key) => {
    const definition = deps.permissions[key];
    return (
      definition !== undefined &&
      isOpen({ module: definition.module }, ctx.entitlements) &&
      isOpen(definition.gate, ctx.entitlements)
    );
  });
}

function present(role: repo.RoleRow, open: readonly PermissionKey[], userCount: number): Role {
  const { allow } = grantOf(role, null);
  return {
    id: role.id,
    code: role.code,
    nameFr: role.nameFr,
    nameAr: role.nameAr,
    isSystem: role.isSystem,
    permissions: open.filter((key) => allow.has(key)),
    userCount,
    version: role.version,
  };
}

export async function listRoles(deps: AuthDeps, ctx: TenantContext): Promise<{ items: Role[] }> {
  return deps.db.withTenant(ctx, async (tx) => {
    await requireEverywhere(tx, ctx, 'auth.role.read');
    const [roles, holders] = [await repo.findRoles(tx), await repo.countHolders(tx)];
    const open = openPermissions(deps, ctx);
    return { items: roles.map((role) => present(role, open, holders.get(role.id) ?? 0)) };
  });
}

export async function listPermissions(deps: AuthDeps, ctx: TenantContext) {
  await deps.db.withTenant(ctx, (tx) => requireEverywhere(tx, ctx, 'auth.role.read'));
  return {
    items: openPermissions(deps, ctx).flatMap((key) => {
      const definition = deps.permissions[key];
      return definition
        ? [
            {
              key,
              nameFr: definition.fr,
              nameAr: definition.ar,
              sensitive: definition.sensitive === true,
            },
          ]
        : [];
    }),
  };
}

export async function createRole(
  deps: AuthDeps,
  input: CreateInput,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Role> {
  const actor = await requireEverywhere(tx, ctx, 'auth.role.manage');
  const open = openPermissions(deps, ctx);
  requireOpen(input.permissions, open);
  requireHeld(actor, input.permissions);
  if (isSystemRoleCode(input.code)) throw new AppError('resource.already_exists');
  const { id } = await onConstraint(
    tx.role.create({
      data: {
        tenantId: ctx.tenantId,
        code: input.code,
        nameFr: input.nameFr,
        nameAr: input.nameAr,
        createdAt: ctx.now,
      },
    }),
    { duplicate: () => new AppError('resource.already_exists') },
  );
  await repo.replacePermissions(tx, ctx.tenantId, id, [...new Set(input.permissions)]);
  const role = await mustFind(tx, id);
  await recordAudit(tx, ctx, {
    action: 'auth.role.created',
    entityType: 'role',
    entityId: id,
    after: auditView(role),
  });
  return present(role, open, 0);
}

export async function updateRole(
  deps: AuthDeps,
  id: string,
  input: UpdateInput,
  ctx: TenantContext,
): Promise<Role> {
  return deps.db.withTenant(ctx, async (tx) => {
    const actor = await requireEverywhere(tx, ctx, 'auth.role.manage');
    const role = await mustFind(tx, id);
    if (role.isSystem) throw new AppError('resource.invalid_state');
    const open = openPermissions(deps, ctx);
    const stored = [...grantOf(role, null).allow];
    // Touching a role changes the rights of everyone who holds it.
    requireHeld(actor, stored);
    if (input.permissions) {
      requireOpen(input.permissions, open);
      requireHeld(actor, input.permissions);
    }
    const { count } = await tx.role.updateMany({
      where: { id, version: input.version },
      data: {
        ...(input.nameFr === undefined ? {} : { nameFr: input.nameFr }),
        ...(input.nameAr === undefined ? {} : { nameAr: input.nameAr }),
        version: { increment: 1 },
      },
    });
    if (count !== 1) throw new AppError('resource.version_conflict');
    if (input.permissions) {
      // The editor never showed permissions of modules that are off, so it cannot have meant
      // to remove them. They come back with the module.
      const visible = new Set<string>(open);
      const hidden = stored.filter((key) => !visible.has(key));
      await repo.replacePermissions(tx, ctx.tenantId, id, [
        ...new Set([...input.permissions, ...hidden]),
      ]);
    }
    const updated = await mustFind(tx, id);
    await recordAudit(tx, ctx, {
      action: 'auth.role.updated',
      entityType: 'role',
      entityId: id,
      before: auditView(role),
      after: auditView(updated),
    });
    return present(updated, open, (await repo.countHolders(tx)).get(id) ?? 0);
  });
}

export async function removeRole(deps: AuthDeps, id: string, ctx: TenantContext): Promise<null> {
  return deps.db.withTenant(ctx, async (tx) => {
    const actor = await requireEverywhere(tx, ctx, 'auth.role.manage');
    const role = await mustFind(tx, id);
    if (role.isSystem) throw new AppError('resource.invalid_state');
    requireHeld(actor, [...grantOf(role, null).allow]);
    await onConstraint(tx.role.deleteMany({ where: { id } }), {
      reference: () => new AppError('resource.in_use'),
    });
    await recordAudit(tx, ctx, {
      action: 'auth.role.deleted',
      entityType: 'role',
      entityId: id,
      before: auditView(role),
    });
    return null;
  });
}

const auditView = (role: repo.RoleRow) => ({
  code: role.code,
  nameFr: role.nameFr,
  nameAr: role.nameAr,
  permissions: [...grantOf(role, null).allow].sort(),
});

async function mustFind(tx: TenantTx, id: string): Promise<repo.RoleRow> {
  const role = await repo.findRole(tx, id);
  if (!role) throw new AppError('resource.not_found');
  return role;
}

function requireOpen(keys: readonly PermissionKey[], open: readonly PermissionKey[]): void {
  const index = keys.findIndex((key) => !open.includes(key));
  if (index >= 0) throw invalidField(`permissions.${index}`, 'unknown');
}

function requireHeld(actor: Access | null, keys: readonly string[]): void {
  if (!actor || keys.some((key) => !actor.can(key, null))) {
    throw new AppError('auth.rights_exceeded');
  }
}
