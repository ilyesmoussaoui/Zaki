import type { PlatformTx } from '../../../platform/database/index.js';
import { toDbDate } from '../domain/calendar.js';
import type { Deps } from '../ports.js';
import { lockTenant, updateTenant } from '../repository/tenants.js';
import { unitOfWork, type Actor } from '../unit-of-work.js';

/** Customers whose trial or paid period ended before today. */
async function overdue(tx: PlatformTx, today: string, id?: string): Promise<string[]> {
  const day = toDbDate(today);
  const rows = await tx.tenant.findMany({
    where: {
      ...(id && { id }),
      subscriptions: { none: { currentPeriodEnd: { gte: day } } },
      OR: [{ status: 'ACTIVE' }, { status: 'TRIAL', trialEndsAt: { lt: day } }],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return rows.map((row) => row.id);
}

/**
 * Daily job. Marks unpaid customers as past due: they keep working, and the renewals list shows
 * them. It never suspends anyone. Each customer has a transaction of its own, so one failure
 * leaves the others done, and running it twice changes nothing.
 */
export async function sweepBilling(deps: Deps, actor: Actor): Promise<{ pastDue: string[] }> {
  const candidates = await deps.db.withPlatform((tx) => overdue(tx, actor.fiscalDate));
  const pastDue: string[] = [];
  for (const id of candidates) {
    await unitOfWork(deps, async (tx, afterCommit) => {
      const tenant = await lockTenant(tx, id);
      // A payment may have arrived since the list was read.
      if ((await overdue(tx, actor.fiscalDate, id)).length === 0) return;
      await tx.subscription.updateMany({
        where: { tenantId: id, status: { in: ['ACTIVE', 'TRIALING'] } },
        data: { status: 'PAST_DUE', version: { increment: 1 } },
      });
      await updateTenant(tx, id, { status: 'PAST_DUE' });
      await tx.platformAuditLog.create({
        data: {
          tenantId: id,
          action: 'super-admin.tenant.past_due',
          entityType: 'tenant',
          entityId: id,
          before: { status: tenant.status },
          after: { status: 'PAST_DUE' },
          createdAt: actor.now,
        },
      });
      await deps.db.setTenant(tx, id);
      const { announce } = await deps.entitlements.publishSnapshot(tx, {
        tenantId: id,
        reason: 'super-admin.tenant.past_due',
        now: actor.now,
      });
      afterCommit(announce);
      pastDue.push(id);
    });
  }
  return { pastDue };
}
