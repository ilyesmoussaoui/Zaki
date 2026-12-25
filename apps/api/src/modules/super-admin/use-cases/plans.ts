import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import { addDays, fromDbDate, toDbDate } from '../domain/calendar.js';
import { without } from '../domain/without.js';
import type { Deps } from '../ports.js';
import { readPlan } from '../repository/billing.js';
import { presetId } from '../repository/tenants.js';
import { invalidField, unitOfWork } from '../unit-of-work.js';

type CreateBody = z.output<typeof platform.subscriptions.createPlan.body>;
type UpdateBody = z.output<typeof platform.subscriptions.updatePlan.body>;
type PriceBody = z.output<typeof platform.subscriptions.addPlanPrice.body>;

export async function createPlan(deps: Deps, ctx: PlatformContext, body: CreateBody) {
  return unitOfWork(deps, async (tx) => {
    if (await tx.plan.findUnique({ where: { code: body.code } }))
      throw new AppError('resource.already_exists', { params: { field: 'code' } });
    const { preset, ...fields } = body;
    const row = await tx.plan.create({ data: { ...fields, presetId: await presetId(tx, preset) } });
    await recordPlatformAudit(tx, ctx, {
      action: 'super-admin.plan.created',
      entityType: 'plan',
      entityId: row.id,
      after: body,
    });
    return readPlan(tx, body.code);
  });
}

export async function updatePlan(deps: Deps, ctx: PlatformContext, code: string, body: UpdateBody) {
  return unitOfWork(deps, async (tx) => {
    const before = await readPlan(tx, code);
    const { preset, nameFr, nameAr, isPublic, isActive } = body;
    const row = await tx.plan.update({
      where: { code },
      data: {
        ...(nameFr !== undefined && { nameFr }),
        ...(nameAr !== undefined && { nameAr }),
        ...(isPublic !== undefined && { isPublic }),
        ...(isActive !== undefined && { isActive }),
        ...(preset && { presetId: await presetId(tx, preset) }),
      },
    });
    await recordPlatformAudit(tx, ctx, {
      action: 'super-admin.plan.updated',
      entityType: 'plan',
      entityId: row.id,
      before: without(before, 'prices'),
      after: JSON.parse(JSON.stringify(body)),
    });
    return readPlan(tx, code);
  });
}

/** Adds a price from a day on. The price before it ends the day before; history stays. */
export async function addPlanPrice(
  deps: Deps,
  ctx: PlatformContext,
  code: string,
  body: PriceBody,
) {
  return unitOfWork(deps, async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM plans WHERE code = ${code} FOR NO KEY UPDATE`;
    const plan = await tx.plan.findUnique({ where: { code } });
    if (!plan) throw new AppError('resource.not_found');
    const last = await tx.planPrice.findFirst({
      where: { planId: plan.id, billingCycle: body.billingCycle },
      orderBy: { validFrom: 'desc' },
    });
    if (last && fromDbDate(last.validFrom) >= body.validFrom)
      throw invalidField('validFrom', 'not_after_last_price');
    if (last)
      await tx.planPrice.update({
        where: { id: last.id },
        data: { validTo: toDbDate(addDays(body.validFrom, -1)) },
      });
    await tx.planPrice.create({
      data: { ...body, planId: plan.id, validFrom: toDbDate(body.validFrom) },
    });
    await recordPlatformAudit(tx, ctx, {
      action: 'super-admin.plan.price_added',
      entityType: 'plan',
      entityId: plan.id,
      after: body,
    });
    return readPlan(tx, code);
  });
}
