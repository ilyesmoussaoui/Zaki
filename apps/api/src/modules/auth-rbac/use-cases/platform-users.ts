import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import { isAddressAllowed } from '../domain/ip-allowlist.js';
import { normalizeSecret, passwordWeakness, temporaryPassword } from '../domain/secrets-policy.js';
import { invalidField, onConstraint } from '../failures.js';
import type { AuthDeps } from '../ports.js';
import { temporaryPasswordExpiry } from './users.js';

type PlatformUser = z.input<typeof platform.platformUser>;
type CreateInput = z.output<typeof platform.platformUsers.create.body>;
type UpdateInput = z.output<typeof platform.platformUsers.update.body>;
type Row = Awaited<ReturnType<PlatformTx['platformUser']['findUniqueOrThrow']>>;

/** Shorter than for customers: this account sees every one of them. */
const TEMPORARY_DAYS = 3;

const present = (user: Row): PlatformUser => ({
  id: user.id,
  email: user.email,
  fullName: user.fullName,
  role: user.role,
  isActive: user.isActive,
  mfaEnabled: user.mfaEnabledAt !== null,
  ipAllowlist: user.ipAllowlist,
  lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
});

const auditView = ({ email, fullName, role, isActive, mfaEnabled, ipAllowlist }: PlatformUser) => ({
  email,
  fullName,
  role,
  isActive,
  mfaEnabled,
  ipAllowlist,
});

export async function listPlatformUsers(deps: AuthDeps): Promise<{ items: PlatformUser[] }> {
  const rows = await deps.db.withPlatform((tx) =>
    tx.platformUser.findMany({ orderBy: { email: 'asc' } }),
  );
  return { items: rows.map(present) };
}

export async function createPlatformUser(
  deps: AuthDeps,
  input: CreateInput,
  ctx: PlatformContext,
): Promise<PlatformUser> {
  const email = input.email.toLowerCase();
  const passwordHash = await hashTemporary(deps, input.temporaryPassword, email);
  return deps.db.withPlatform(async (tx) => {
    await requireOwner(tx, ctx);
    const user = await onConstraint(
      tx.platformUser.create({
        data: {
          email,
          fullName: input.fullName,
          role: input.role,
          ipAllowlist: input.ipAllowlist,
          passwordHash,
          tempPasswordExpiresAt: temporaryPasswordExpiry(ctx.now, TEMPORARY_DAYS),
          createdAt: ctx.now,
        },
      }),
      { duplicate: () => new AppError('resource.already_exists') },
    );
    await recordPlatformAudit(tx, ctx, {
      action: 'platform.user.created',
      entityType: 'platform_user',
      entityId: user.id,
      after: auditView(present(user)),
    });
    return present(user);
  });
}

export async function updatePlatformUser(
  deps: AuthDeps,
  id: string,
  input: UpdateInput,
  ctx: PlatformContext,
): Promise<PlatformUser> {
  const { role, isActive, resetTotp, temporaryPassword: secret, ipAllowlist } = input;
  if (id === ctx.identity.platformUserId) {
    // Owners cannot demote, disable or reset themselves, so one owner always remains.
    if ([role, isActive, resetTotp, secret].some((change) => change !== undefined)) {
      throw new AppError('auth.forbidden');
    }
    if (ipAllowlist && !isAddressAllowed(ctx.ip, ipAllowlist)) {
      throw invalidField('ipAllowlist', 'excludes_you');
    }
  }
  const before = await deps.db.withPlatform((tx) => tx.platformUser.findUnique({ where: { id } }));
  if (!before) throw new AppError('resource.not_found');
  const passwordHash = secret ? await hashTemporary(deps, secret, before.email) : null;

  return deps.db.withPlatform(async (tx) => {
    await requireOwner(tx, ctx);
    const user = await tx.platformUser.update({
      where: { id },
      data: {
        ...(role === undefined ? {} : { role }),
        ...(isActive === undefined ? {} : { isActive }),
        ...(ipAllowlist === undefined ? {} : { ipAllowlist }),
        ...(resetTotp || passwordHash
          ? { mfaSecretEnc: null, mfaEnabledAt: null, mfaLastStep: null }
          : {}),
        ...(passwordHash
          ? {
              passwordHash,
              tempPasswordExpiresAt: temporaryPasswordExpiry(ctx.now, TEMPORARY_DAYS),
            }
          : {}),
      },
    });
    if (isActive === false || resetTotp || passwordHash) {
      await tx.platformSession.updateMany({
        where: { platformUserId: id, revokedAt: null },
        data: { revokedAt: ctx.now },
      });
    }
    await recordPlatformAudit(tx, ctx, {
      action: 'platform.user.updated',
      entityType: 'platform_user',
      entityId: id,
      before: auditView(present(before)),
      after: { ...auditView(present(user)), passwordReset: passwordHash !== null },
    });
    return present(user);
  });
}

/**
 * The first owner of an installation, and the way back in when the only owner loses their phone.
 * Run from the server's command line, never from a route: it needs access to the machine.
 */
export async function restorePlatformOwner(
  deps: Pick<AuthDeps, 'db' | 'hasher'>,
  input: { readonly email: string; readonly fullName: string },
  now: Date,
): Promise<{ email: string; temporaryPassword: string }> {
  const email = input.email.trim().toLowerCase();
  const secret = temporaryPassword();
  const access = {
    passwordHash: await deps.hasher.hash(secret),
    tempPasswordExpiresAt: temporaryPasswordExpiry(now, TEMPORARY_DAYS),
    role: 'OWNER' as const,
    isActive: true,
    mfaSecretEnc: null,
    mfaEnabledAt: null,
    mfaLastStep: null,
    ipAllowlist: [],
  };
  await deps.db.withPlatform(async (tx) => {
    const user = await tx.platformUser.upsert({
      where: { email },
      create: { email, fullName: input.fullName, ...access },
      update: access,
    });
    await tx.platformSession.updateMany({
      where: { platformUserId: user.id, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.platformAuditLog.create({
      data: {
        platformUserId: user.id,
        action: 'platform.owner.restored',
        entityType: 'platform_user',
        entityId: user.id,
        createdAt: now,
      },
    });
  });
  return { email, temporaryPassword: secret };
}

/**
 * Locks the owners, then checks that the caller still is one. Two owners who demote each other
 * at the same moment are handled one after the other, and the second is refused.
 */
async function requireOwner(tx: PlatformTx, ctx: PlatformContext): Promise<void> {
  const owners = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM platform_users WHERE role = 'OWNER' AND is_active
    ORDER BY id FOR NO KEY UPDATE`;
  if (!owners.some((o) => o.id === ctx.identity.platformUserId)) {
    throw new AppError('auth.forbidden');
  }
}

async function hashTemporary(deps: AuthDeps, secret: string, email: string): Promise<string> {
  const password = normalizeSecret(secret);
  const weakness = passwordWeakness(password, [email, email.split('@')[0] ?? '']);
  if (weakness) throw invalidField('temporaryPassword', `password.${weakness}`);
  return deps.hasher.hash(password);
}
