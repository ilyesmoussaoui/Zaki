import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import type { PlatformTx, Prisma } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import { nextPeriod, renewalState } from '../domain/billing.js';
import { fromDbDate, toDbDate, type IsoDate } from '../domain/calendar.js';
import { without } from '../domain/without.js';

export type SubscriptionView = z.input<typeof platform.subscription>;
export type PlanView = z.input<typeof platform.plan>;
type BillingCycle = SubscriptionView['billingCycle'];

const full = {
  plan: { select: { code: true } },
  subscriptionPayments: {
    orderBy: { id: 'desc' },
    include: { recordedBy: { select: { fullName: true } } },
  },
} satisfies Prisma.SubscriptionInclude;
type Row = Prisma.SubscriptionGetPayload<{ include: typeof full }>;

function toView(row: Row, today: IsoDate): SubscriptionView {
  const startedOn = fromDbDate(row.startedOn);
  const currentPeriodEnd = fromDbDate(row.currentPeriodEnd);
  return {
    id: row.id,
    tenantId: row.tenantId,
    planCode: row.plan.code,
    status: row.status,
    billingCycle: row.billingCycle,
    amountHt: row.amountHt.toFixed(4),
    startedOn,
    currentPeriodStart: fromDbDate(row.currentPeriodStart),
    currentPeriodEnd,
    nextPeriod: nextPeriod(startedOn, row.billingCycle, currentPeriodEnd),
    renewsOn: row.renewsOn && fromDbDate(row.renewsOn),
    graceDays: row.graceDays,
    renewal: renewalState(currentPeriodEnd, row.graceDays, today),
    payments: row.subscriptionPayments.map((p) => ({
      id: p.id,
      method: p.method,
      status: p.status,
      amount: p.amount.toFixed(4),
      paidOn: fromDbDate(p.paidOn),
      periodStart: fromDbDate(p.periodStart),
      periodEnd: fromDbDate(p.periodEnd),
      reference: p.reference,
      note: p.note,
      recordedBy: p.recordedBy.fullName,
      confirmedAt: p.confirmedAt?.toISOString() ?? null,
    })),
    version: row.version,
  };
}

export async function readSubscription(tx: PlatformTx, id: string, today: IsoDate) {
  const row = await tx.subscription.findUnique({ where: { id }, include: full });
  if (!row) throw new AppError('resource.not_found');
  return toView(row, today);
}

export async function listSubscriptions(tx: PlatformTx, tenantId: string, today: IsoDate) {
  if (!(await tx.tenant.findUnique({ where: { id: tenantId }, select: { id: true } })))
    throw new AppError('resource.not_found');
  const rows = await tx.subscription.findMany({
    where: { tenantId },
    include: full,
    orderBy: { startedOn: 'desc' },
  });
  return rows.map((row) => toView(row, today));
}

export async function listRenewals(tx: PlatformTx, until: IsoDate, today: IsoDate) {
  const rows = await tx.subscription.findMany({
    where: {
      status: { in: ['ACTIVE', 'PAST_DUE'] },
      currentPeriodEnd: { lte: toDbDate(until) },
      tenant: { status: { not: 'ARCHIVED' } },
    },
    include: { ...full, tenant: { select: { displayName: true, status: true } } },
    orderBy: [{ currentPeriodEnd: 'asc' }, { id: 'asc' }],
  });
  return rows.map((row) => {
    const { displayName, status: tenantStatus } = row.tenant;
    return { ...without(toView(row, today), 'payments'), displayName, tenantStatus };
  });
}

const planParts = {
  preset: { select: { code: true } },
  planPrices: { orderBy: [{ validFrom: 'desc' }, { billingCycle: 'asc' }] },
} satisfies Prisma.PlanInclude;

function toPlan(row: Prisma.PlanGetPayload<{ include: typeof planParts }>): PlanView {
  return {
    code: row.code,
    nameFr: row.nameFr,
    nameAr: row.nameAr,
    preset: row.preset.code as PlanView['preset'],
    isPublic: row.isPublic,
    isActive: row.isActive,
    prices: row.planPrices.map((price) => ({
      billingCycle: price.billingCycle,
      amountHt: price.amountHt.toFixed(4),
      validFrom: fromDbDate(price.validFrom),
      validTo: price.validTo && fromDbDate(price.validTo),
    })),
  };
}

export async function listPlans(tx: PlatformTx): Promise<PlanView[]> {
  const rows = await tx.plan.findMany({ include: planParts, orderBy: { code: 'asc' } });
  return rows.map(toPlan);
}

export async function readPlan(tx: PlatformTx, code: string): Promise<PlanView> {
  const row = await tx.plan.findUnique({ where: { code }, include: planParts });
  if (!row) throw new AppError('resource.not_found');
  return toPlan(row);
}

export async function activePlanId(tx: PlatformTx, code: string): Promise<string> {
  const row = await tx.plan.findUnique({ where: { code } });
  if (!row?.isActive)
    throw new AppError('request.invalid', { fields: [{ path: 'planCode', code: 'unknown_plan' }] });
  return row.id;
}

/** The catalogue price on a day, or null. */
export async function planPriceOn(
  tx: PlatformTx,
  planId: string,
  billingCycle: BillingCycle,
  day: IsoDate,
) {
  const date = toDbDate(day);
  const price = await tx.planPrice.findFirst({
    where: {
      planId,
      billingCycle,
      validFrom: { lte: date },
      OR: [{ validTo: null }, { validTo: { gte: date } }],
    },
    orderBy: { validFrom: 'desc' },
  });
  return price?.amountHt ?? null;
}
