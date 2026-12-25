import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import { canMovePayment, LIVE_SUBSCRIPTION, nextPeriod, periodAt } from '../domain/billing.js';
import { addDays, fromDbDate, toDbDate } from '../domain/calendar.js';
import { canApply } from '../domain/tenant-lifecycle.js';
import type { Deps } from '../ports.js';
import { activePlanId, planPriceOn, readSubscription } from '../repository/billing.js';
import { LIVE, lockTenant, updateTenant } from '../repository/tenants.js';
import { unitOfWork, type AfterCommit } from '../unit-of-work.js';

type StartInput = z.output<typeof platform.subscriptions.create.body>;
type UpdateBody = z.output<typeof platform.subscriptions.update.body>;
type CancelBody = z.output<typeof platform.subscriptions.cancel.body>;
type PaymentBody = z.output<typeof platform.subscriptions.recordPayment.body>;

/** Writes the subscription only. The caller holds the tenant's lock and sets its status. */
export async function startSubscription(
  tx: PlatformTx,
  ctx: PlatformContext,
  tenantId: string,
  input: StartInput,
): Promise<string> {
  if (await tx.subscription.findFirst({ where: { tenantId, status: { in: [...LIVE] } } }))
    throw new AppError('resource.already_exists', { params: { field: 'subscription' } });
  const planId = await activePlanId(tx, input.planCode);
  const amountHt =
    input.amountHt ?? (await planPriceOn(tx, planId, input.billingCycle, input.startsOn));
  if (amountHt === null) throw new AppError('billing.price_missing');
  const period = periodAt(input.startsOn, input.billingCycle, 0);
  const row = await tx.subscription.create({
    data: {
      tenantId,
      planId,
      status: 'ACTIVE',
      billingCycle: input.billingCycle,
      amountHt,
      startedOn: toDbDate(input.startsOn),
      currentPeriodStart: toDbDate(period.start),
      currentPeriodEnd: toDbDate(period.end),
      renewsOn: toDbDate(addDays(period.end, 1)),
      graceDays: input.graceDays,
    },
  });
  await recordPlatformAudit(tx, ctx, {
    tenantId,
    action: 'super-admin.subscription.started',
    entityType: 'subscription',
    entityId: row.id,
    after: {
      plan: input.planCode,
      billingCycle: input.billingCycle,
      amountHt: row.amountHt.toFixed(4),
      periodEnd: period.end,
    },
  });
  return row.id;
}

/** Gives a paying customer full rights back. A suspension stays until someone lifts it. */
async function activateTenant(
  tx: PlatformTx,
  afterCommit: AfterCommit,
  deps: Deps,
  ctx: PlatformContext,
  tenant: Awaited<ReturnType<typeof lockTenant>>,
) {
  if (tenant.status === 'PROSPECT' || !canApply('ACTIVATE', tenant.status)) return;
  await updateTenant(tx, tenant.id, { status: 'ACTIVE' });
  await deps.db.setTenant(tx, tenant.id);
  const reason = 'super-admin.subscription.paid';
  const published = await deps.entitlements.publishSnapshot(tx, {
    tenantId: tenant.id,
    reason,
    now: ctx.now,
  });
  afterCommit(published.announce);
}

export async function createSubscription(
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  input: StartInput,
) {
  return unitOfWork(deps, async (tx, afterCommit) => {
    const tenant = await lockTenant(tx, tenantId);
    if (tenant.status === 'PROSPECT' || tenant.status === 'ARCHIVED')
      throw new AppError('resource.invalid_state', { params: { state: tenant.status } });
    const id = await startSubscription(tx, ctx, tenantId, input);
    if (periodAt(input.startsOn, input.billingCycle, 0).end >= ctx.fiscalDate)
      await activateTenant(tx, afterCommit, deps, ctx, tenant);
    return readSubscription(tx, id, ctx.fiscalDate);
  });
}

/** Locks the customer first, then reads: every path takes the locks in the same order. */
async function lockSubscription(tx: PlatformTx, id: string, expectedVersion?: number) {
  const owner = await tx.subscription.findUnique({ where: { id }, select: { tenantId: true } });
  if (!owner) throw new AppError('resource.not_found');
  const tenant = await lockTenant(tx, owner.tenantId);
  const row = await tx.subscription.findUniqueOrThrow({ where: { id } });
  if (expectedVersion !== undefined && row.version !== expectedVersion)
    throw new AppError('resource.version_conflict');
  return { tenant, row };
}

const assertLive = (status: Parameters<typeof LIVE_SUBSCRIPTION.has>[0]) => {
  if (!LIVE_SUBSCRIPTION.has(status))
    throw new AppError('resource.invalid_state', { params: { state: status } });
};

export async function updateSubscription(
  deps: Deps,
  ctx: PlatformContext,
  id: string,
  body: UpdateBody,
) {
  return unitOfWork(deps, async (tx) => {
    const { row } = await lockSubscription(tx, id, body.version);
    assertLive(row.status);
    const before = await readSubscription(tx, id, ctx.fiscalDate);
    await tx.subscription.update({
      where: { id },
      data: {
        ...(body.planCode && { planId: await activePlanId(tx, body.planCode) }),
        ...(body.amountHt && { amountHt: body.amountHt }),
        ...(body.graceDays !== undefined && { graceDays: body.graceDays }),
        version: { increment: 1 },
      },
    });
    const after = await readSubscription(tx, id, ctx.fiscalDate);
    const terms = (v: typeof after) => ({
      plan: v.planCode,
      amountHt: v.amountHt,
      graceDays: v.graceDays,
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId: row.tenantId,
      action: 'super-admin.subscription.updated',
      entityType: 'subscription',
      entityId: id,
      reason: body.reason,
      before: terms(before),
      after: terms(after),
    });
    return after;
  });
}

export async function cancelSubscription(
  deps: Deps,
  ctx: PlatformContext,
  id: string,
  body: CancelBody,
) {
  return unitOfWork(deps, async (tx) => {
    const { row } = await lockSubscription(tx, id, body.version);
    assertLive(row.status);
    await tx.subscription.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        cancelledAt: ctx.now,
        cancellationReason: body.reason,
        renewsOn: null,
        version: { increment: 1 },
      },
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId: row.tenantId,
      action: 'super-admin.subscription.cancelled',
      entityType: 'subscription',
      entityId: id,
      reason: body.reason,
      before: { status: row.status },
      after: { status: 'CANCELLED', accessUntil: fromDbDate(row.currentPeriodEnd) },
    });
    return readSubscription(tx, id, ctx.fiscalDate);
  });
}

export async function recordPayment(
  deps: Deps,
  ctx: PlatformContext,
  subscriptionId: string,
  body: PaymentBody,
) {
  return unitOfWork(deps, async (tx) => {
    const { row } = await lockSubscription(tx, subscriptionId);
    assertLive(row.status);
    const end = fromDbDate(row.currentPeriodEnd);
    const period =
      body.period === 'CURRENT'
        ? { start: fromDbDate(row.currentPeriodStart), end }
        : nextPeriod(fromDbDate(row.startedOn), row.billingCycle, end);
    const payment = await tx.subscriptionPayment.create({
      data: {
        subscriptionId,
        tenantId: row.tenantId,
        method: body.method,
        amount: body.amount,
        paidOn: toDbDate(body.paidOn),
        periodStart: toDbDate(period.start),
        periodEnd: toDbDate(period.end),
        reference: body.reference ?? null,
        note: body.note ?? null,
        recordedById: ctx.identity.platformUserId,
      },
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId: row.tenantId,
      action: 'super-admin.payment.recorded',
      entityType: 'subscription_payment',
      entityId: payment.id,
      after: { method: body.method, amount: payment.amount.toFixed(4), periodEnd: period.end },
    });
    return readSubscription(tx, subscriptionId, ctx.fiscalDate);
  });
}

async function movePayment(
  tx: PlatformTx,
  ctx: PlatformContext,
  id: string,
  to: 'CONFIRMED' | 'REJECTED' | 'REFUNDED',
  reason: string | null,
) {
  const found = await tx.subscriptionPayment.findUnique({ where: { id } });
  if (!found) throw new AppError('resource.not_found');
  const locked = await lockSubscription(tx, found.subscriptionId);
  const payment = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id } });
  if (!canMovePayment(payment.status, to))
    throw new AppError('resource.invalid_state', { params: { state: payment.status } });
  await tx.subscriptionPayment.update({
    where: { id },
    data: { status: to, ...(to === 'CONFIRMED' && { confirmedAt: ctx.now }) },
  });
  await recordPlatformAudit(tx, ctx, {
    tenantId: payment.tenantId,
    action: `super-admin.payment.${to.toLowerCase()}`,
    entityType: 'subscription_payment',
    entityId: id,
    reason,
    before: { status: payment.status },
    after: { status: to, amount: payment.amount.toFixed(4) },
  });
  return { payment, ...locked };
}

export async function confirmPayment(
  deps: Deps,
  ctx: PlatformContext,
  id: string,
  settlesPeriod: boolean,
) {
  return unitOfWork(deps, async (tx, afterCommit) => {
    const { payment, row, tenant } = await movePayment(tx, ctx, id, 'CONFIRMED', null);
    if (settlesPeriod) {
      assertLive(row.status);
      const paidUntil = fromDbDate(payment.periodEnd);
      const current = fromDbDate(row.currentPeriodEnd);
      const next = nextPeriod(fromDbDate(row.startedOn), row.billingCycle, current);
      if (paidUntil !== current && paidUntil !== next.end)
        throw new AppError('billing.period_not_payable', { params: { expected: next.end } });
      const upToDate = paidUntil >= ctx.fiscalDate;
      await tx.subscription.update({
        where: { id: row.id },
        data: {
          currentPeriodStart: payment.periodStart,
          currentPeriodEnd: payment.periodEnd,
          renewsOn: toDbDate(addDays(paidUntil, 1)),
          status: upToDate ? 'ACTIVE' : 'PAST_DUE',
          version: { increment: 1 },
        },
      });
      if (paidUntil !== current)
        await recordPlatformAudit(tx, ctx, {
          tenantId: row.tenantId,
          action: 'super-admin.subscription.renewed',
          entityType: 'subscription',
          entityId: row.id,
          before: { periodEnd: current },
          after: { periodEnd: paidUntil },
        });
      if (upToDate) await activateTenant(tx, afterCommit, deps, ctx, tenant);
    }
    return readSubscription(tx, row.id, ctx.fiscalDate);
  });
}

export async function closePayment(
  deps: Deps,
  ctx: PlatformContext,
  id: string,
  to: 'REJECTED' | 'REFUNDED',
  reason: string,
) {
  return unitOfWork(deps, async (tx) => {
    const { row } = await movePayment(tx, ctx, id, to, reason);
    return readSubscription(tx, row.id, ctx.fiscalDate);
  });
}
