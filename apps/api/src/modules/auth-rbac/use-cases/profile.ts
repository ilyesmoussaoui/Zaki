import type { api } from '@zaki/contracts';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, type TenantContext } from '../../../platform/kernel/index.js';
import { AttemptLimiter } from '../attempt-limiter.js';
import { pepperPin } from '../crypto/pin-pepper.js';
import { normalizeSecret, passwordWeakness, pinWeakness } from '../domain/secrets-policy.js';
import { THROTTLES } from '../domain/throttle.js';
import { invalidField } from '../failures.js';
import { describeMe, preferencesOf } from '../identity.js';
import type { AuthDeps } from '../ports.js';
import * as repo from '../repository.js';

type Me = api.Me;

export function getMe(deps: AuthDeps, ctx: TenantContext): Promise<Me> {
  return deps.db.withTenant(ctx, (tx) => readMe(tx, ctx));
}

async function readMe(tx: TenantTx, ctx: TenantContext): Promise<Me> {
  const support = ctx.identity.impersonation;
  const user = support
    ? { fullName: support.agent, fullNameAr: null, locale: ctx.identity.locale, preferences: {} }
    : await tx.user.findFirstOrThrow({ where: { id: ctx.identity.userId } });
  return describeMe(tx, ctx.identity, user, ctx.entitlements);
}

/** A null value removes a preference. Others are kept, so two screens can save separately. */
export async function updatePreferences(
  deps: AuthDeps,
  input: {
    locale?: Me['user']['locale'] | undefined;
    preferences?: Me['user']['preferences'] | undefined;
  },
  ctx: TenantContext,
): Promise<Me> {
  return deps.db.withTenant(ctx, async (tx) => {
    const user = await tx.user.findFirstOrThrow({ where: { id: ctx.identity.userId } });
    const merged = Object.fromEntries(
      Object.entries({ ...preferencesOf(user.preferences), ...input.preferences }).filter(
        ([, value]) => value !== null,
      ),
    );
    if (JSON.stringify(merged).length > MAX_PREFERENCES) {
      throw invalidField('preferences', 'too_large');
    }
    await tx.user.updateMany({
      where: { id: user.id },
      data: {
        ...(input.locale ? { locale: input.locale } : {}),
        ...(input.preferences ? { preferences: merged } : {}),
      },
    });
    return readMe(tx, ctx);
  });
}
/** Loaded with every start of the application. */
const MAX_PREFERENCES = 32_768;

export async function changePassword(
  deps: AuthDeps,
  input: { current: string; next: string },
  ctx: TenantContext,
): Promise<null> {
  const user = await confirmPassword(deps, input.current, 'current', ctx);
  const next = normalizeSecret(input.next);
  const weakness = passwordWeakness(next, [user.username]);
  if (weakness) throw invalidField('next', `password.${weakness}`);
  if (next === normalizeSecret(input.current)) throw invalidField('next', 'password.unchanged');
  const passwordHash = await deps.hasher.hash(next);
  await deps.db.withTenant(ctx, async (tx) => {
    const changed = await repo.updateUser(
      tx,
      { id: user.id, passwordHash: user.passwordHash },
      { passwordHash, mustChangePassword: false, tempPasswordExpiresAt: null, status: 'ACTIVE' },
    );
    if (!changed) throw new AppError('resource.version_conflict');
    await repo.revokeSessions(tx, user.id, ctx.now, ctx.identity.sessionId);
    await recordAudit(tx, ctx, {
      action: 'auth.password.changed',
      entityType: 'user',
      entityId: user.id,
    });
  });
  return null;
}

export async function setPin(
  deps: AuthDeps,
  input: { password: string; pin: string },
  ctx: TenantContext,
): Promise<null> {
  const user = await confirmPassword(deps, input.password, 'password', ctx);
  const weakness = pinWeakness(input.pin);
  if (weakness) throw invalidField('pin', `pin.${weakness}`);
  const pinHash = await deps.hasher.hash(
    pepperPin(deps.keys.pin, ctx.tenantId, user.id, input.pin),
  );
  await deps.db.withTenant(ctx, async (tx) => {
    await repo.updateUser(tx, { id: user.id }, { pinHash });
    await recordAudit(tx, ctx, {
      action: 'auth.pin.changed',
      entityType: 'user',
      entityId: user.id,
    });
  });
  return null;
}

/** An open screen is not proof of who sits in front of it. */
async function confirmPassword(
  deps: AuthDeps,
  password: string,
  field: string,
  ctx: TenantContext,
) {
  const limiter = new AttemptLimiter(deps.cache);
  const subject = `confirm\n${ctx.tenantId}\n${ctx.identity.userId}`;
  await limiter.take(THROTTLES.password, subject, ctx.now);
  const user = await deps.db.withTenant(ctx, (tx) =>
    tx.user.findFirstOrThrow({ where: { id: ctx.identity.userId } }),
  );
  if (!(await deps.hasher.verify(user.passwordHash, normalizeSecret(password)))) {
    throw invalidField(field, 'password.incorrect');
  }
  await limiter.clear(THROTTLES.password, subject, ctx.now);
  return user;
}
