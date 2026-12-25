import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import {
  issueImpersonationToken,
  TENANT_COOKIE,
  type ImpersonationPort,
} from '../../auth-rbac/index.js';
import type { Deps } from '../ports.js';
import { lockTenant } from '../repository/tenants.js';
import { unitOfWork } from '../unit-of-work.js';

const LIFETIME_MS = 30 * 60_000;

/** The customer reads this in their own journal: who came in, why, and when they left. */
async function tellCustomer(
  tx: PlatformTx,
  deps: Pick<Deps, 'db'>,
  session: { id: string; tenantId: string; reason: string },
  event: { action: 'started' | 'ended'; agent: string; now: Date; ip: string | null },
) {
  await deps.db.setTenant(tx, session.tenantId);
  await tx.auditLog.create({
    data: {
      tenantId: session.tenantId,
      impersonationSessionId: session.id,
      action: `super-admin.support_access.${event.action}`,
      entityType: 'impersonation_session',
      entityId: session.id,
      reason: session.reason,
      after: { agent: event.agent },
      ipAddress: event.ip,
      createdAt: event.now,
    },
  });
}

async function close(
  tx: PlatformTx,
  deps: Pick<Deps, 'db'>,
  session: { id: string; tenantId: string; reason: string; platformUserId: string },
  by: { agent: string; platformUserId: string; now: Date; ip: string | null },
) {
  const { count } = await tx.impersonationSession.updateMany({
    where: { id: session.id, endedAt: null },
    data: { endedAt: by.now },
  });
  if (count === 0) return;
  await tellCustomer(tx, deps, session, { action: 'ended', ...by });
  await tx.platformAuditLog.create({
    data: {
      tenantId: session.tenantId,
      platformUserId: by.platformUserId,
      action: 'super-admin.impersonation.ended',
      entityType: 'impersonation_session',
      entityId: session.id,
      ipAddress: by.ip,
      createdAt: by.now,
    },
  });
}

export async function startImpersonation(
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  reason: string,
) {
  const me = ctx.identity.platformUserId;
  const { token, hash } = issueImpersonationToken();
  const expiresAt = new Date(ctx.now.getTime() + LIFETIME_MS);
  const id = await unitOfWork(deps, async (tx) => {
    const tenant = await lockTenant(tx, tenantId);
    if (tenant.status === 'PROSPECT')
      throw new AppError('resource.invalid_state', { params: { state: tenant.status } });
    // One browser holds one customer session, so the previous one would be forgotten open.
    const open = await tx.impersonationSession.findMany({
      where: { platformUserId: me, endedAt: null, expiresAt: { gt: ctx.now } },
    });
    const by = { agent: ctx.identity.fullName, platformUserId: me, now: ctx.now, ip: ctx.ip };
    for (const session of open) await close(tx, deps, session, by);

    const session = await tx.impersonationSession.create({
      data: {
        platformUserId: me,
        tenantId,
        reason,
        tokenHash: hash,
        ipAddress: ctx.ip,
        startedAt: ctx.now,
        expiresAt,
      },
    });
    await tellCustomer(tx, deps, session, { action: 'started', ...by });
    await recordPlatformAudit(tx, ctx, {
      tenantId,
      action: 'super-admin.impersonation.started',
      entityType: 'impersonation_session',
      entityId: session.id,
      reason,
    });
    return session.id;
  });
  ctx.reply.cookie(TENANT_COOKIE, token, LIFETIME_MS / 1000);
  return { id, expiresAt: expiresAt.toISOString(), redirectTo: deps.config.publicUrl };
}

export async function endImpersonation(deps: Deps, ctx: PlatformContext, id: string) {
  const { platformUserId, role, fullName } = ctx.identity;
  const isMine = await unitOfWork(deps, async (tx) => {
    const session = await tx.impersonationSession.findUnique({ where: { id } });
    const mine = session?.platformUserId === platformUserId;
    // Support staff end their own sessions. An administrator can stop anyone's.
    if (!session || (!mine && role === 'SUPPORT')) throw new AppError('resource.not_found');
    await close(tx, deps, session, { agent: fullName, platformUserId, now: ctx.now, ip: ctx.ip });
    return mine;
  });
  if (isMine) ctx.reply.cookie(TENANT_COOKIE, null);
  return null;
}

export async function listImpersonations(deps: Deps, tenantId: string) {
  const rows = await deps.db.withPlatform((tx) =>
    tx.impersonationSession.findMany({
      where: { tenantId },
      include: { platformUser: { select: { fullName: true } } },
      orderBy: { id: 'desc' },
      take: 200,
    }),
  );
  return rows.map((row): z.input<typeof platform.impersonation> => ({
    id: row.id,
    tenantId: row.tenantId,
    agent: row.platformUser.fullName,
    reason: row.reason,
    startedAt: row.startedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
  }));
}

/** What auth-rbac asks about a support session. `resolve` runs on every request of one. */
export function impersonationPort(deps: Pick<Deps, 'db'>): ImpersonationPort {
  return {
    async resolve(tokenHash, now) {
      // One query on the unique hash. An administrator dismissed meanwhile is out at once.
      const [row] = await deps.db.withPlatform(
        (tx) => tx.$queryRaw<NonNullable<Awaited<ReturnType<ImpersonationPort['resolve']>>>[]>`
          SELECT s.id AS "sessionId", s.tenant_id AS "tenantId", u.id AS "platformUserId",
                 u.full_name AS agent, s.reason, s.expires_at AS "expiresAt"
            FROM impersonation_sessions s
            JOIN platform_users u ON u.id = s.platform_user_id
           WHERE s.token_hash = ${tokenHash} AND s.ended_at IS NULL
             AND s.expires_at > ${now} AND u.is_active`,
      );
      return row ?? null;
    },
    /** The agent logged out from the customer's screen. */
    end: (sessionId, now) =>
      unitOfWork(deps, async (tx) => {
        const session = await tx.impersonationSession.findUnique({
          where: { id: sessionId },
          include: { platformUser: { select: { fullName: true } } },
        });
        if (!session) return;
        const { platformUserId, platformUser } = session;
        const by = { agent: platformUser.fullName, platformUserId, now, ip: null };
        await close(tx, deps, session, by);
      }),
  };
}
