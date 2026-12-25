import type { api } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { rightsBeyond, type Access } from '../domain/access.js';
import { accessOf } from '../domain/roles.js';
import { normalizeSecret, passwordWeakness } from '../domain/secrets-policy.js';
import { invalidField, onConstraint } from '../failures.js';
import type { AuthDeps } from '../ports.js';
import * as repo from '../repository.js';

type User = z.input<typeof api.user>;
type CreateInput = z.output<typeof api.users.create.body>;
type UpdateInput = z.output<typeof api.users.update.body>;

/** An invitation nobody used, or a reset nobody noticed, must not stay open. */
export const TEMPORARY_PASSWORD_DAYS = 7;
export const temporaryPasswordExpiry = (now: Date, days = TEMPORARY_PASSWORD_DAYS): Date =>
  new Date(now.getTime() + days * 86_400_000);

export function present(user: repo.UserRow): User {
  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    fullNameAr: user.fullNameAr,
    email: user.email,
    phone: user.phone,
    locale: user.locale,
    status: user.status,
    isTenantOwner: user.isTenantOwner,
    hasPin: user.pinHash !== null,
    roles: user.userRoles.map((r) => ({ roleId: r.roleId, dossierId: r.scopeDossierId })),
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    version: user.version,
  };
}

/** Kept in the audit log. Never a password or PIN, not even hashed. */
const auditView = (user: repo.UserRow) => {
  const { id, username, fullName, fullNameAr, email, phone, locale, status, roles } = present(user);
  return { id, username, fullName, fullNameAr, email, phone, locale, status, roles };
};

export async function listUsers(
  deps: AuthDeps,
  query: { cursor?: string | undefined; limit: number; q?: string | undefined },
  ctx: TenantContext,
) {
  return deps.db.withTenant(ctx, async (tx) => {
    await requireEverywhere(tx, ctx, 'auth.user.read');
    const after = query.cursor ? decodeCursor(z.string().max(80), query.cursor) : null;
    const rows = await repo.listUsers(tx, { after, take: query.limit + 1, search: query.q });
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items: items.map(present),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last.username) : null,
    };
  });
}

export async function getUser(deps: AuthDeps, id: string, ctx: TenantContext): Promise<User> {
  return deps.db.withTenant(ctx, async (tx) => {
    await requireEverywhere(tx, ctx, 'auth.user.read');
    return present(await mustFind(tx, id));
  });
}

export async function createUser(
  deps: AuthDeps,
  input: CreateInput,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<User> {
  const passwordHash = await hashTemporary(deps, input.temporaryPassword, input.username);
  const assigned = await resolveRoles(tx, input.roles);
  if (assigned.isOwner) await repo.lockOwners(tx, ctx.tenantId);
  const actor = await requireEverywhere(tx, ctx, 'auth.user.manage');
  requireRightsOver(actor, assigned);
  await deps.quota.take(tx, ctx);
  const { id } = await onConstraint(
    tx.user.create({
      data: {
        tenantId: ctx.tenantId,
        username: input.username,
        fullName: input.fullName,
        fullNameAr: input.fullNameAr ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        ...(input.locale ? { locale: input.locale } : {}),
        passwordHash,
        tempPasswordExpiresAt: temporaryPasswordExpiry(ctx.now),
        isTenantOwner: assigned.isOwner,
        createdAt: ctx.now,
      },
    }),
    { duplicate: alreadyExists },
  );
  await assign(tx, ctx.tenantId, id, input.roles);
  const created = await mustFind(tx, id);
  await recordAudit(tx, ctx, {
    action: 'auth.user.created',
    entityType: 'user',
    entityId: id,
    after: auditView(created),
  });
  return present(created);
}

export async function updateUser(
  deps: AuthDeps,
  id: string,
  input: UpdateInput,
  ctx: TenantContext,
): Promise<User> {
  return deps.db.withTenant(ctx, async (tx) => {
    const assigned = input.roles ? await resolveRoles(tx, input.roles) : null;
    const { target } = await manage(tx, ctx, id, assigned?.isOwner ?? false, (actor) => {
      if (!assigned) return;
      // Nobody changes their own rights, not even an owner: the last one could shut themselves out.
      if (id === ctx.identity.userId) throw new AppError('auth.forbidden');
      requireRightsOver(actor, assigned);
    });
    const saved = await onConstraint(
      repo.updateUser(
        tx,
        { id, version: input.version },
        {
          ...(input.fullName === undefined ? {} : { fullName: input.fullName }),
          ...(input.fullNameAr === undefined ? {} : { fullNameAr: input.fullNameAr }),
          ...(input.email === undefined ? {} : { email: input.email }),
          ...(input.phone === undefined ? {} : { phone: input.phone }),
          ...(input.locale === undefined ? {} : { locale: input.locale }),
          ...(assigned ? { isTenantOwner: assigned.isOwner } : {}),
        },
      ),
      { duplicate: alreadyExists },
    );
    if (!saved) throw new AppError('resource.version_conflict');
    if (input.roles) await assign(tx, ctx.tenantId, id, input.roles);
    const updated = await mustFind(tx, id);
    await recordAudit(tx, ctx, {
      action: 'auth.user.updated',
      entityType: 'user',
      entityId: id,
      before: auditView(target),
      after: auditView(updated),
    });
    return present(updated);
  });
}

export async function setUserStatus(
  deps: AuthDeps,
  id: string,
  input: { status: 'ACTIVE' | 'DISABLED'; version: number },
  ctx: TenantContext,
): Promise<User> {
  return deps.db.withTenant(ctx, async (tx) => {
    if (id === ctx.identity.userId) throw new AppError('auth.forbidden');
    const { target } = await manage(tx, ctx, id);
    const wasOn = repo.canSignIn(target);
    const isOn = input.status === 'ACTIVE';
    // Someone who never chose a password goes back to being invited, not active.
    const status = isOn && target.mustChangePassword ? 'INVITED' : input.status;
    if (isOn && !wasOn) await deps.quota.take(tx, ctx);
    if (!isOn && wasOn) await deps.quota.release(tx, ctx);
    const saved = await repo.updateUser(
      tx,
      { id, version: input.version },
      { status, disabledAt: isOn ? null : ctx.now },
    );
    if (!saved) throw new AppError('resource.version_conflict');
    if (!isOn) await repo.revokeSessions(tx, id, ctx.now);
    await recordAudit(tx, ctx, {
      action: isOn ? 'auth.user.enabled' : 'auth.user.disabled',
      entityType: 'user',
      entityId: id,
      before: { status: target.status },
      after: { status },
    });
    return present(await mustFind(tx, id));
  });
}

export async function resetUserPassword(
  deps: AuthDeps,
  id: string,
  temporaryPassword: string,
  ctx: TenantContext,
): Promise<null> {
  // Their own password is changed from their profile, which asks for the current one.
  if (id === ctx.identity.userId) throw new AppError('auth.forbidden');
  const { username } = await deps.db.withTenant(ctx, (tx) => mustFind(tx, id));
  const passwordHash = await hashTemporary(deps, temporaryPassword, username);
  return deps.db.withTenant(ctx, async (tx) => {
    await manage(tx, ctx, id);
    await repo.updateUser(
      tx,
      { id },
      {
        passwordHash,
        mustChangePassword: true,
        tempPasswordExpiresAt: temporaryPasswordExpiry(ctx.now),
        // Whoever may reset the password must not inherit the PIN, which approves sales.
        pinHash: null,
        failedLogins: 0,
      },
    );
    await repo.revokeSessions(tx, id, ctx.now);
    await recordAudit(tx, ctx, {
      action: 'auth.password.reset',
      entityType: 'user',
      entityId: id,
    });
    return null;
  });
}

// Shared checks -----------------------------------------------------------------------

/**
 * Users and roles belong to the whole tenant. The kernel accepted a permission held in the
 * current company; here it must be held everywhere. Rights are read again in this transaction,
 * because the request may have waited behind the one that removed them.
 */
export async function requireEverywhere(
  tx: TenantTx,
  ctx: TenantContext,
  permission: 'auth.user.read' | 'auth.user.manage' | 'auth.role.read' | 'auth.role.manage',
): Promise<Access | null> {
  if (ctx.identity.impersonation) return null;
  const access = await repo.currentAccess(tx, ctx.identity.userId);
  if (!access.can(permission, null)) throw new AppError('auth.forbidden');
  return access;
}

export function requireRightsOver(actor: Access | null, target: Access): void {
  if (!actor || rightsBeyond(actor, target).length > 0) throw new AppError('auth.rights_exceeded');
}

async function manage(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  becomesOwner = false,
  check?: (actor: Access) => void,
) {
  const seen = await mustFind(tx, id);
  if (seen.isTenantOwner || becomesOwner) await repo.lockOwners(tx, ctx.tenantId);
  const actor = await requireEverywhere(tx, ctx, 'auth.user.manage');
  const target = await mustFind(tx, id);
  requireRightsOver(actor, accessOf(target.userRoles));
  if (actor) check?.(actor);
  return { target };
}

async function mustFind(tx: TenantTx, id: string): Promise<repo.UserRow> {
  const user = await repo.findUser(tx, id);
  if (!user) throw new AppError('resource.not_found');
  return user;
}

async function resolveRoles(
  tx: TenantTx,
  assignments: readonly repo.RoleAssignment[],
): Promise<Access> {
  const roles = new Map(
    (
      await repo.findRoles(
        tx,
        assignments.map((a) => a.roleId),
      )
    ).map((r) => [r.id, r]),
  );
  const seen = new Set<string>();
  return accessOf(
    assignments.map((a, i) => {
      const role = roles.get(a.roleId);
      if (!role) throw invalidField(`roles.${i}.roleId`, 'unknown');
      // An owner owns the whole account. Within one company, the manager role is meant.
      if (role.isSystem && role.code === 'OWNER' && a.dossierId !== null) {
        throw invalidField(`roles.${i}.dossierId`, 'owner_is_everywhere');
      }
      const key = `${a.roleId}/${a.dossierId ?? ''}`;
      if (seen.has(key)) throw invalidField(`roles.${i}`, 'duplicate');
      seen.add(key);
      return { scopeDossierId: a.dossierId, role };
    }),
  );
}

const assign = (
  tx: TenantTx,
  tenantId: string,
  userId: string,
  roles: readonly repo.RoleAssignment[],
) =>
  onConstraint(repo.replaceAssignments(tx, tenantId, userId, roles), {
    // The roles were just read, so the missing row is the company.
    reference: () => invalidField('roles', 'unknown_dossier'),
  });

const alreadyExists = () => new AppError('resource.already_exists');

async function hashTemporary(deps: AuthDeps, secret: string, username: string): Promise<string> {
  const password = normalizeSecret(secret);
  const weakness = passwordWeakness(password, [username]);
  if (weakness) throw invalidField('temporaryPassword', `password.${weakness}`);
  return deps.hasher.hash(password);
}
