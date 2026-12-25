import { PERMISSION_KEYS, type api } from '@zaki/contracts';
import type {
  PublicContext,
  RequestMeta,
  TenantContext,
  TenantIdentity,
} from '../../../platform/kernel/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import { recordAudit } from '../../../platform/database/index.js';
import { AttemptLimiter } from '../attempt-limiter.js';
import { auditSignIn } from '../audit.js';
import {
  firstExpiry,
  issueTenantToken,
  KEEP_ENDED_MS,
  parseTenantToken,
  renewedExpiry,
  TENANT_SESSION,
} from '../domain/session.js';
import { normalizeSecret } from '../domain/secrets-policy.js';
import { addressBucket, THROTTLES } from '../domain/throttle.js';
import { describeMe, identityOf } from '../identity.js';
import type { AuthDeps } from '../ports.js';
import * as repo from '../repository.js';

export const TENANT_COOKIE = '__Host-zaki_session';

/**
 * Every refusal is the same `auth.invalid_credentials` and takes the same time, whether the
 * company, the user or the password is wrong. Otherwise the form would confirm usernames.
 */
export async function login(
  deps: AuthDeps,
  input: { tenant: string; username: string; password: string },
  ctx: PublicContext,
): Promise<api.Me> {
  const limiter = new AttemptLimiter(deps.cache);
  const address = addressBucket(ctx.ip);
  const account = `${input.tenant}\n${input.username}`;
  await limiter.check(THROTTLES.address, address, ctx.now);
  await limiter.take(THROTTLES.password, account, ctx.now);

  const tenant = await deps.db.resolveTenant(input.tenant);
  const tenantId = tenant && tenant.status !== 'PROSPECT' ? tenant.tenantId : null;
  const found =
    tenantId === null
      ? null
      : await deps.db.withTenant({ tenantId }, (tx) => repo.findUserByName(tx, input.username));
  const candidate = found && repo.canSignIn(found) ? found : null;
  const password = normalizeSecret(input.password);
  const correct = await deps.hasher.verify(candidate?.passwordHash ?? null, password);

  if (!candidate || !correct) {
    await limiter.countFailure(THROTTLES.address, address, ctx.now);
    if (found) {
      await deps.db.withTenant({ tenantId: found.tenantId }, async (tx) => {
        await tx.user.updateMany({
          where: { id: found.id },
          data: { failedLogins: { increment: 1 } },
        });
        await auditSignIn(tx, found.tenantId, found.id, 'auth.session.refused', ctx);
      });
    }
    throw new AppError('auth.invalid_credentials');
  }
  if (candidate.tempPasswordExpiresAt && candidate.tempPasswordExpiresAt <= ctx.now) {
    throw new AppError('auth.temporary_password_expired');
  }

  const issued = issueTenantToken(candidate.tenantId);
  const rehashed = deps.hasher.isOutdated(candidate.passwordHash)
    ? { passwordHash: await deps.hasher.hash(password) }
    : {};
  const snapshot = await deps.snapshots.current(candidate.tenantId, ctx.now);
  const me = await deps.db.withTenant({ tenantId: candidate.tenantId }, async (tx) => {
    // The password was checked outside this transaction. A reset or a deactivation that
    // happened in between must win, so the update requires the same hash and status.
    const { count } = await tx.user.updateMany({
      where: {
        id: candidate.id,
        passwordHash: candidate.passwordHash,
        status: { in: ['ACTIVE', 'INVITED'] },
      },
      data: { failedLogins: 0, lastLoginAt: ctx.now, ...rehashed },
    });
    if (count !== 1) throw new AppError('auth.invalid_credentials');
    const session = await tx.userSession.create({
      data: {
        tenantId: candidate.tenantId,
        userId: candidate.id,
        refreshTokenHash: issued.hash,
        ipAddress: ctx.ip,
        userAgent: ctx.userAgent?.slice(0, 400) ?? null,
        createdAt: ctx.now,
        expiresAt: firstExpiry(ctx.now, TENANT_SESSION),
      },
    });
    await tx.userSession.deleteMany({
      where: {
        userId: candidate.id,
        expiresAt: { lt: new Date(ctx.now.getTime() - KEEP_ENDED_MS) },
      },
    });
    await auditSignIn(tx, candidate.tenantId, candidate.id, 'auth.session.opened', ctx);
    const identity = identityOf(candidate, session.id, await repo.listDossiers(tx));
    return describeMe(tx, identity, candidate, snapshot);
  });
  await limiter.clear(THROTTLES.password, account, ctx.now);
  ctx.reply.cookie(TENANT_COOKIE, issued.token, TENANT_SESSION.absoluteMs / 1000);
  return me;
}

/** Called for every request, so revoking a session or a role takes effect at the next click. */
export async function readTenantSession(
  deps: AuthDeps,
  token: string | undefined,
  meta: RequestMeta,
): Promise<TenantIdentity | null> {
  const parsed = token === undefined ? null : parseTenantToken(token);
  if (parsed === null) return null;
  if (parsed.kind === 'impersonation') return readSupportSession(deps, parsed.hash, meta);

  return deps.db.withTenant({ tenantId: parsed.tenantId }, async (tx) => {
    const session = await repo.findSession(tx, parsed.hash, meta.now);
    if (!session || !repo.canSignIn(session.user)) return null;
    const expiresAt = renewedExpiry(session, meta.now, TENANT_SESSION);
    if (expiresAt) {
      await tx.userSession.updateMany({ where: { id: session.id }, data: { expiresAt } });
    }
    return identityOf(session.user, session.id, await repo.listDossiers(tx));
  });
}

/** A support agent sees what the owner sees. The kernel and the database role refuse writes. */
async function readSupportSession(
  deps: AuthDeps,
  tokenHash: string,
  meta: RequestMeta,
): Promise<TenantIdentity | null> {
  const support = await deps.impersonation?.resolve(tokenHash, meta.now);
  if (!support || support.expiresAt <= meta.now) return null;
  const { sessionId, platformUserId, agent, reason, expiresAt } = support;
  const dossiers = await deps.db.withTenant(
    { tenantId: support.tenantId, readOnly: true },
    repo.listDossiers,
  );
  return {
    tenantId: support.tenantId,
    // Not a user of the tenant. Nothing can be written under this id: the role is read-only.
    userId: platformUserId,
    username: 'support',
    sessionId,
    locale: 'fr',
    isTenantOwner: false,
    mustChangePassword: false,
    dossiers: new Map(dossiers.map((d) => [d.id, new Set(PERMISSION_KEYS)])),
    defaultDossierId: dossiers[0]?.id ?? null,
    impersonation: { sessionId, platformUserId, agent, reason, expiresAt },
  };
}

export async function logout(deps: AuthDeps, ctx: TenantContext): Promise<null> {
  const support = ctx.identity.impersonation;
  if (support) {
    await deps.impersonation?.end(support.sessionId, ctx.now);
  } else {
    await deps.db.withTenant(ctx, async (tx) => {
      await tx.userSession.updateMany({
        where: { id: ctx.identity.sessionId, revokedAt: null },
        data: { revokedAt: ctx.now },
      });
      await recordAudit(tx, ctx, {
        action: 'auth.session.closed',
        entityType: 'user',
        entityId: ctx.identity.userId,
      });
    });
  }
  ctx.reply.cookie(TENANT_COOKIE, null);
  return null;
}
