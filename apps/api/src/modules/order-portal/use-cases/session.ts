import type { portal } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  fiscalDateOf,
  type PortalContext,
  type PortalIdentity,
  type PublicContext,
  type RequestMeta,
} from '../../../platform/kernel/index.js';
import {
  addressBucket,
  AttemptLimiter,
  firstExpiry,
  issueScopedToken,
  KEEP_ENDED_MS,
  normalizeSecret,
  parseScopedToken,
  passwordWeakness,
  renewedExpiry,
} from '../../auth-rbac/index.js';
import {
  INVITATION_PREFIX,
  PORTAL_COOKIE,
  SESSION,
  SESSION_PREFIX,
  THROTTLES,
} from '../domain/access.js';
import { readLogin } from '../domain/login.js';
import type { OrderPortalDeps } from '../ports.js';
import { endSessions, readSettings } from '../repository.js';
import { findDoor, isReachable, supplierOf, type Door, type Place } from './front.js';

type Me = z.input<typeof portal.portalMe>;
type User = NonNullable<Awaited<ReturnType<typeof readUser>>>;

const readUser = (tx: TenantTx, dossierId: string, where: { id: string }) =>
  tx.portalUser.findFirst({ where: { ...where, dossierId } });
const loginOf = (user: Pick<User, 'phone' | 'email'>) => user.phone ?? user.email ?? '';

/** The door, seen as a company at work, for the calls of other modules. */
export async function atWork(deps: OrderPortalDeps, door: Door, meta: RequestMeta) {
  return {
    ...door,
    userId: null,
    requestId: meta.requestId,
    now: meta.now,
    fiscalDate: fiscalDateOf(meta.now),
    entitlements: await deps.snapshots.current(door.tenantId, meta.now),
  };
}

async function describeMe(
  deps: OrderPortalDeps,
  tx: TenantTx,
  door: Door,
  user: User,
  meta: RequestMeta,
): Promise<Me> {
  const d = await atWork(deps, door, meta);
  const client = await deps.desk.client(tx, d, user.partnerId);
  if (!client) throw new AppError('auth.unauthenticated');
  const settings = await readSettings(tx, door.dossierId);
  const isClosed = !settings.acceptsOrders || d.entitlements.lifecycle !== 'ACTIVE';
  return {
    fullName: user.fullName,
    login: loginOf(user),
    locale: user.locale === 'ar' ? 'ar' : 'fr',
    client: { name: client.name, nameAr: client.nameAr, address: client.address },
    supplier: await supplierOf(tx, door),
    seesAccount: user.seesAccount,
    ordering: {
      state: isClosed ? 'CLOSED' : client.isBlocked || client.isArchived ? 'BLOCKED' : 'OPEN',
      minimumHt: settings.minimumOrderHt,
    },
  };
}

async function openSession(tx: TenantTx, user: User, ctx: PublicContext) {
  const issued = issueScopedToken(SESSION_PREFIX, user.tenantId);
  await tx.portalSession.create({
    data: {
      tenantId: user.tenantId,
      portalUserId: user.id,
      tokenHash: issued.hash,
      ipAddress: ctx.ip,
      userAgent: ctx.userAgent,
      createdAt: ctx.now,
      expiresAt: firstExpiry(ctx.now, SESSION),
    },
  });
  await tx.portalSession.deleteMany({
    where: {
      portalUserId: user.id,
      expiresAt: { lt: new Date(ctx.now.getTime() - KEEP_ENDED_MS) },
    },
  });
  return issued.token;
}
const giveCookie = (ctx: PublicContext, token: string) =>
  ctx.reply.cookie(PORTAL_COOKIE, token, SESSION.absoluteMs / 1000);

/**
 * Every refusal is the same answer after the same time, whether the company, the person or the
 * password is wrong. Otherwise the form would tell who buys from whom.
 */
export async function login(
  deps: OrderPortalDeps,
  input: Place & { readonly login: string; readonly password: string },
  ctx: PublicContext,
): Promise<Me> {
  const limiter = new AttemptLimiter(deps.cache);
  const address = addressBucket(ctx.ip);
  const who = readLogin(input.login);
  const account = [input.tenant, input.company ?? '', JSON.stringify(who ?? input.login)].join(
    '\n',
  );
  await limiter.check(THROTTLES.address, address, ctx.now);
  await limiter.take(THROTTLES.password, account, ctx.now);

  const door = await findDoor(deps, input, ctx.now);
  const found =
    door && who
      ? await deps.db.withTenant(door, (tx) =>
          tx.portalUser.findFirst({
            where: { dossierId: door.dossierId, isActive: true, ...who },
          }),
        )
      : null;
  const password = normalizeSecret(input.password);
  const isRight = await deps.hasher.verify(found?.passwordHash ?? null, password);
  if (!door || !found?.passwordHash || !isRight) {
    await limiter.countFailure(THROTTLES.address, address, ctx.now);
    throw new AppError('auth.invalid_credentials');
  }

  const { passwordHash } = found;
  const rehashed = deps.hasher.isOutdated(passwordHash)
    ? { passwordHash: await deps.hasher.hash(password) }
    : {};
  const { me, token } = await deps.db.withTenant(door, async (tx) => {
    // Someone may have disabled this person, or changed the password, since it was checked.
    const { count } = await tx.portalUser.updateMany({
      where: { id: found.id, passwordHash, isActive: true },
      data: { lastLoginAt: ctx.now, ...rehashed },
    });
    if (count !== 1) throw new AppError('auth.invalid_credentials');
    const me = await describeMe(deps, tx, door, found, ctx);
    return { me, token: await openSession(tx, found, ctx) };
  });
  await limiter.clear(THROTTLES.password, account, ctx.now);
  giveCookie(ctx, token);
  return me;
}

/** Called for every request, so disabling a person takes effect at the next click. */
export async function readSession(
  deps: Pick<OrderPortalDeps, 'db'>,
  token: string | undefined,
  meta: RequestMeta,
): Promise<PortalIdentity | null> {
  const parsed = token === undefined ? null : parseScopedToken(SESSION_PREFIX, token);
  if (!parsed) return null;
  return deps.db.withTenant({ tenantId: parsed.tenantId }, async (tx) => {
    const session = await tx.portalSession.findFirst({
      where: { tokenHash: parsed.hash, revokedAt: null, expiresAt: { gt: meta.now } },
      include: { portalUser: true },
    });
    if (!session?.portalUser.isActive) return null;
    const expiresAt = renewedExpiry(session, meta.now, SESSION);
    if (expiresAt) {
      await tx.portalSession.updateMany({ where: { id: session.id }, data: { expiresAt } });
    }
    const { portalUser: user } = session;
    return {
      tenantId: user.tenantId,
      dossierId: user.dossierId,
      clientId: user.partnerId,
      portalUserId: user.id,
      sessionId: session.id,
      fullName: user.fullName,
      seesAccount: user.seesAccount,
    };
  });
}

const own = (tx: TenantTx, { identity }: PortalContext) =>
  tx.portalUser.findFirstOrThrow({ where: { id: identity.portalUserId } });

export const me = (deps: OrderPortalDeps, ctx: PortalContext): Promise<Me> =>
  deps.db.withTenant(ctx, async (tx) =>
    describeMe(deps, tx, ctx.identity, await own(tx, ctx), ctx),
  );

export async function setLocale(
  deps: OrderPortalDeps,
  locale: portal.PortalLocale,
  ctx: PortalContext,
): Promise<null> {
  await deps.db.withTenant(ctx, (tx) =>
    tx.portalUser.updateMany({ where: { id: ctx.identity.portalUserId }, data: { locale } }),
  );
  return null;
}

export async function logout(deps: OrderPortalDeps, ctx: PortalContext): Promise<null> {
  await deps.db.withTenant(ctx, (tx) =>
    tx.portalSession.updateMany({
      where: { id: ctx.identity.sessionId, revokedAt: null },
      data: { revokedAt: ctx.now },
    }),
  );
  ctx.reply.cookie(PORTAL_COOKIE, null);
  return null;
}

function requireGoodPassword(password: string, path: string, user: User): void {
  const weakness = passwordWeakness(
    password,
    [user.phone?.slice(4), user.email, user.email?.split('@')[0]].flatMap((text) => text ?? []),
  );
  if (!weakness) return;
  throw new AppError('request.invalid', { fields: [{ path, code: `password.${weakness}` }] });
}

export async function changePassword(
  deps: OrderPortalDeps,
  input: { readonly current: string; readonly next: string },
  ctx: PortalContext,
): Promise<null> {
  const limiter = new AttemptLimiter(deps.cache);
  const subject = `confirm\n${ctx.identity.portalUserId}`;
  await limiter.take(THROTTLES.password, subject, ctx.now);
  const user = await deps.db.withTenant(ctx, (tx) => own(tx, ctx));
  if (!(await deps.hasher.verify(user.passwordHash, normalizeSecret(input.current)))) {
    throw new AppError('request.invalid', {
      fields: [{ path: 'current', code: 'password.incorrect' }],
    });
  }
  await limiter.clear(THROTTLES.password, subject, ctx.now);
  const next = normalizeSecret(input.next);
  requireGoodPassword(next, 'next', user);
  const passwordHash = await deps.hasher.hash(next);
  await deps.db.withTenant(ctx, async (tx) => {
    const { count } = await tx.portalUser.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash },
      data: { passwordHash },
    });
    if (count !== 1) throw new AppError('resource.version_conflict');
    await endSessions(tx, user.id, ctx.now, ctx.identity.sessionId);
  });
  return null;
}

// Invitations --------------------------------------------------------------------------

const invalidInvitation = () => new AppError('portal.invitation_invalid');

/** The invitation, its person and the door, when all three still hold. */
async function findInvitation(deps: OrderPortalDeps, token: string, ctx: PublicContext) {
  const parsed = parseScopedToken(INVITATION_PREFIX, token);
  if (!parsed || !(await isKnown(deps, parsed.tenantId, ctx.now))) return null;
  const { tenantId, hash } = parsed;
  return deps.db.withTenant({ tenantId }, async (tx) => {
    const invitation = await tx.portalInvitation.findFirst({
      where: { tokenHash: hash, usedAt: null, cancelledAt: null, expiresAt: { gt: ctx.now } },
      include: { portalUser: true },
    });
    if (!invitation?.portalUser.isActive) return null;
    const { portalUser: user, id } = invitation;
    return { id, user, door: { tenantId, dossierId: user.dossierId } };
  });
}
/** The id inside a link is whatever its sender wrote, so it may name nobody. */
async function isKnown(deps: OrderPortalDeps, tenantId: string, now: Date): Promise<boolean> {
  const exists = await deps.db.withTenant({ tenantId }, (tx) =>
    tx.tenant.count({ where: { id: tenantId } }),
  );
  return exists > 0 && isReachable(deps, tenantId, now);
}

async function requireInvitation(deps: OrderPortalDeps, token: string, ctx: PublicContext) {
  const limiter = new AttemptLimiter(deps.cache);
  const address = addressBucket(ctx.ip);
  await limiter.check(THROTTLES.invitation, address, ctx.now);
  const found = await findInvitation(deps, token, ctx);
  if (found) return found;
  await limiter.countFailure(THROTTLES.invitation, address, ctx.now);
  throw invalidInvitation();
}

export async function readInvitation(deps: OrderPortalDeps, token: string, ctx: PublicContext) {
  const { user, door } = await requireInvitation(deps, token, ctx);
  return deps.db.withTenant(door, async (tx) => {
    const client = await deps.desk.client(tx, await atWork(deps, door, ctx), user.partnerId);
    if (!client) throw invalidInvitation();
    return {
      fullName: user.fullName,
      login: loginOf(user),
      locale: user.locale === 'ar' ? ('ar' as const) : ('fr' as const),
      client: { name: client.name, nameAr: client.nameAr },
      supplier: await supplierOf(tx, door),
      isReset: user.passwordHash !== null,
    };
  });
}

export async function acceptInvitation(
  deps: OrderPortalDeps,
  input: {
    readonly token: string;
    readonly password: string;
    readonly locale: portal.PortalLocale;
  },
  ctx: PublicContext,
): Promise<Me> {
  const { id, user, door } = await requireInvitation(deps, input.token, ctx);
  const password = normalizeSecret(input.password);
  requireGoodPassword(password, 'password', user);
  const passwordHash = await deps.hasher.hash(password);
  const { me, token } = await deps.db.withTenant(door, async (tx) => {
    // Two people may open the same link. The first to choose a password keeps it.
    const { count } = await tx.portalInvitation.updateMany({
      where: { id, usedAt: null, cancelledAt: null },
      data: { usedAt: ctx.now },
    });
    if (count !== 1) throw invalidInvitation();
    const changed = await tx.portalUser.updateMany({
      where: { id: user.id, isActive: true },
      data: { passwordHash, locale: input.locale, lastLoginAt: ctx.now },
    });
    if (changed.count !== 1) throw invalidInvitation();
    await endSessions(tx, user.id, ctx.now);
    const me = await describeMe(deps, tx, door, { ...user, locale: input.locale }, ctx);
    return { me, token: await openSession(tx, user, ctx) };
  });
  giveCookie(ctx, token);
  return me;
}
