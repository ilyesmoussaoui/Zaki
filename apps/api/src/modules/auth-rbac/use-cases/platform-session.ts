import { randomBytes } from 'node:crypto';
import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import {
  AppError,
  type PlatformContext,
  type PlatformIdentity,
  type PublicContext,
  type RequestMeta,
} from '../../../platform/kernel/index.js';
import { AttemptLimiter } from '../attempt-limiter.js';
import { auditPlatformSignIn } from '../audit.js';
import { open, seal } from '../crypto/secret-box.js';
import { isAddressAllowed } from '../domain/ip-allowlist.js';
import { normalizeSecret, passwordWeakness } from '../domain/secrets-policy.js';
import {
  firstExpiry,
  issuePlatformToken,
  KEEP_ENDED_MS,
  parsePlatformToken,
  PLATFORM_SESSION,
  renewedExpiry,
} from '../domain/session.js';
import { addressBucket, THROTTLES } from '../domain/throttle.js';
import { base32, matchTotp, otpauthUri, TOTP_SECRET_BYTES } from '../domain/totp.js';
import { invalidField } from '../failures.js';
import type { AuthDeps } from '../ports.js';

export const PLATFORM_COOKIE = '__Host-zaki_platform';
const ISSUER = 'Zaki Control Plane';

type LoginInput = z.output<typeof platform.platformSession.login.body>;
type LoginResult = z.input<typeof platform.platformSession.login.response>;
type Me = z.input<typeof platform.platformMe>;
type PlatformUser = NonNullable<Awaited<ReturnType<typeof findByEmail>>>;

const findByEmail = (tx: PlatformTx, email: string) =>
  tx.platformUser.findUnique({ where: { email } });

const totpSubject = (platformUserId: string) => `platform\n${platformUserId}`;

export function presentMe(user: Me): Me {
  return { id: user.id, email: user.email, fullName: user.fullName, role: user.role };
}

export async function platformLogin(
  deps: AuthDeps,
  input: LoginInput,
  ctx: PublicContext,
): Promise<LoginResult> {
  const limiter = new AttemptLimiter(deps.cache);
  const address = addressBucket(ctx.ip);
  const email = input.email.toLowerCase();
  const account = `platform\n${email}`;
  await limiter.check(THROTTLES.address, address, ctx.now);
  await limiter.take(THROTTLES.password, account, ctx.now);

  const found = await deps.db.withPlatform((tx) => findByEmail(tx, email));
  const user =
    found?.isActive === true && isAddressAllowed(ctx.ip, found.ipAllowlist) ? found : null;
  const password = normalizeSecret(input.password);
  if (!(await deps.hasher.verify(user?.passwordHash ?? null, password)) || !user) {
    return refuse(found?.id ?? null);
  }
  if (user.tempPasswordExpiresAt && user.tempPasswordExpiresAt <= ctx.now) {
    throw new AppError('auth.temporary_password_expired');
  }
  // The password is right: later steps of the same login must not use up its attempts.
  await limiter.clear(THROTTLES.password, account, ctx.now);

  const enrolled = user.mfaEnabledAt !== null;
  if (input.totp === undefined) {
    return enrolled ? { step: 'TOTP_REQUIRED' } : startEnrolment(deps, user);
  }
  await limiter.take(THROTTLES.totp, totpSubject(user.id), ctx.now);
  const step = user.mfaSecretEnc
    ? matchTotp(
        open(deps.keys.totp, user.id, user.mfaSecretEnc),
        input.totp,
        ctx.now,
        user.mfaLastStep,
      )
    : null;
  if (step === null) return refuse(user.id);
  // Checked after the code, so a weak new password does not cost an attempt at the code.
  const chosen = enrolled ? {} : await choosePassword(deps, user, password, input.newPassword);

  const issued = issuePlatformToken();
  await deps.db.withPlatform(async (tx) => {
    const { count } = await tx.platformUser.updateMany({
      where: {
        id: user.id,
        isActive: true,
        passwordHash: user.passwordHash,
        mfaSecretEnc: user.mfaSecretEnc,
        OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }],
      },
      data: {
        mfaLastStep: step,
        lastLoginAt: ctx.now,
        ...(enrolled ? {} : { mfaEnabledAt: ctx.now, ...chosen }),
      },
    });
    if (count !== 1) throw new AppError('auth.invalid_credentials');
    await tx.platformSession.create({
      data: {
        platformUserId: user.id,
        tokenHash: issued.hash,
        ipAddress: ctx.ip,
        userAgent: ctx.userAgent?.slice(0, 400) ?? null,
        createdAt: ctx.now,
        expiresAt: firstExpiry(ctx.now, PLATFORM_SESSION),
      },
    });
    await tx.platformSession.deleteMany({
      where: {
        platformUserId: user.id,
        expiresAt: { lt: new Date(ctx.now.getTime() - KEEP_ENDED_MS) },
      },
    });
    if (!enrolled) await auditPlatformSignIn(tx, user.id, 'platform.totp.enrolled', ctx);
    await auditPlatformSignIn(tx, user.id, 'platform.session.opened', ctx);
  });
  await limiter.clear(THROTTLES.totp, totpSubject(user.id), ctx.now);
  ctx.reply.cookie(PLATFORM_COOKIE, issued.token, PLATFORM_SESSION.absoluteMs / 1000);
  return { step: 'DONE', me: presentMe(user) };

  async function refuse(knownUserId: string | null): Promise<never> {
    await limiter.countFailure(THROTTLES.address, address, ctx.now);
    if (knownUserId) {
      await deps.db.withPlatform((tx) =>
        auditPlatformSignIn(tx, knownUserId, 'platform.session.refused', ctx),
      );
    }
    throw new AppError('auth.invalid_credentials');
  }
}

/** The secret counts only once a code made from it comes back. Until then it can be replaced. */
async function startEnrolment(deps: AuthDeps, user: PlatformUser): Promise<LoginResult> {
  const secret = randomBytes(TOTP_SECRET_BYTES);
  const { count } = await deps.db.withPlatform((tx) =>
    tx.platformUser.updateMany({
      where: { id: user.id, mfaEnabledAt: null, passwordHash: user.passwordHash },
      data: { mfaSecretEnc: seal(deps.keys.totp, user.id, secret), mfaLastStep: null },
    }),
  );
  if (count !== 1) throw new AppError('auth.invalid_credentials');
  return {
    step: 'TOTP_ENROLMENT',
    secret: base32(secret),
    otpauthUri: otpauthUri(secret, user.email, ISSUER),
    passwordChange: user.tempPasswordExpiresAt !== null,
  };
}

async function choosePassword(
  deps: AuthDeps,
  user: PlatformUser,
  current: string,
  next: string | undefined,
): Promise<{ passwordHash?: string; tempPasswordExpiresAt?: null }> {
  if (user.tempPasswordExpiresAt === null) return {};
  if (next === undefined) throw invalidField('newPassword', 'required');
  return {
    passwordHash: await hashChosenPassword(deps, next, current, user.email, 'newPassword'),
    tempPasswordExpiresAt: null,
  };
}

async function hashChosenPassword(
  deps: AuthDeps,
  next: string,
  current: string,
  email: string,
  field: string,
): Promise<string> {
  const password = normalizeSecret(next);
  const weakness = passwordWeakness(password, [email, email.split('@')[0] ?? '']);
  if (weakness) throw invalidField(field, `password.${weakness}`);
  if (password === current) throw invalidField(field, 'password.unchanged');
  return deps.hasher.hash(password);
}

export async function readPlatformSession(
  deps: AuthDeps,
  token: string | undefined,
  meta: RequestMeta,
): Promise<PlatformIdentity | null> {
  const parsed = token === undefined ? null : parsePlatformToken(token);
  if (parsed === null) return null;
  return deps.db.withPlatform(async (tx) => {
    const session = await tx.platformSession.findFirst({
      where: { tokenHash: parsed.hash, revokedAt: null, expiresAt: { gt: meta.now } },
      include: { platformUser: true },
    });
    const user = session?.platformUser;
    if (!session || !user?.isActive || !isAddressAllowed(meta.ip, user.ipAllowlist)) return null;
    const expiresAt = renewedExpiry(session, meta.now, PLATFORM_SESSION);
    if (expiresAt) {
      await tx.platformSession.updateMany({ where: { id: session.id }, data: { expiresAt } });
    }
    return {
      platformUserId: user.id,
      sessionId: session.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    };
  });
}

export async function platformLogout(deps: AuthDeps, ctx: PlatformContext): Promise<null> {
  await deps.db.withPlatform(async (tx) => {
    await tx.platformSession.updateMany({
      where: { id: ctx.identity.sessionId, revokedAt: null },
      data: { revokedAt: ctx.now },
    });
    await recordPlatformAudit(tx, ctx, {
      action: 'platform.session.closed',
      entityType: 'platform_user',
      entityId: ctx.identity.platformUserId,
    });
  });
  ctx.reply.cookie(PLATFORM_COOKIE, null);
  return null;
}

/**
 * Asks for a new code before an irreversible step, such as publishing a ruleset. The code that
 * opened the session was used up, so whoever finds an open screen cannot go further.
 */
export async function verifyFreshTotp(
  deps: AuthDeps,
  tx: PlatformTx,
  platformUserId: string,
  code: string,
  now: Date,
): Promise<void> {
  const limiter = new AttemptLimiter(deps.cache);
  await limiter.take(THROTTLES.totp, totpSubject(platformUserId), now);
  const user = await tx.platformUser.findUnique({ where: { id: platformUserId } });
  const step =
    user?.isActive === true && user.mfaEnabledAt && user.mfaSecretEnc
      ? matchTotp(open(deps.keys.totp, user.id, user.mfaSecretEnc), code, now, user.mfaLastStep)
      : null;
  if (step === null) throw new AppError('auth.invalid_credentials');
  const { count } = await tx.platformUser.updateMany({
    where: { id: platformUserId, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }] },
    data: { mfaLastStep: step },
  });
  if (count !== 1) throw new AppError('auth.invalid_credentials');
  await limiter.clear(THROTTLES.totp, totpSubject(platformUserId), now);
}

export async function changePlatformPassword(
  deps: AuthDeps,
  input: { current: string; next: string; totp: string },
  ctx: PlatformContext,
): Promise<null> {
  const { platformUserId, email, sessionId } = ctx.identity;
  const limiter = new AttemptLimiter(deps.cache);
  const subject = `confirm\nplatform\n${platformUserId}`;
  await limiter.take(THROTTLES.password, subject, ctx.now);
  const user = await deps.db.withPlatform((tx) =>
    tx.platformUser.findUniqueOrThrow({ where: { id: platformUserId } }),
  );
  const current = normalizeSecret(input.current);
  if (!(await deps.hasher.verify(user.passwordHash, current))) {
    throw invalidField('current', 'password.incorrect');
  }
  await limiter.clear(THROTTLES.password, subject, ctx.now);
  const passwordHash = await hashChosenPassword(deps, input.next, current, email, 'next');
  await deps.db.withPlatform(async (tx) => {
    await verifyFreshTotp(deps, tx, platformUserId, input.totp, ctx.now);
    const { count } = await tx.platformUser.updateMany({
      where: { id: platformUserId, passwordHash: user.passwordHash },
      data: { passwordHash },
    });
    if (count !== 1) throw new AppError('resource.version_conflict');
    await tx.platformSession.updateMany({
      where: { platformUserId, revokedAt: null, id: { not: sessionId } },
      data: { revokedAt: ctx.now },
    });
    await recordPlatformAudit(tx, ctx, {
      action: 'platform.password.changed',
      entityType: 'platform_user',
      entityId: platformUserId,
    });
  });
  return null;
}
