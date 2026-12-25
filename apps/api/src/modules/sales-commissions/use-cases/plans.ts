import type { api } from '@zaki/contracts';
import { D, toAmount } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { familyTree } from '../../catalog-colisage/index.js';
import { ladderDefect, type Ladder } from '../domain/scale.js';
import { invalidField, notFound, onConstraint } from '../failures.js';
import { isoDate, toDb, toDbDate } from '../repository/convert.js';
import {
  findPlan,
  findPlans,
  presentPlan,
  replaceTiers,
  termsOf,
  type PlanRow,
} from '../repository/plans.js';

type Bodies = typeof api.commissionPlans;
type View = z.input<typeof api.commissionPlan>;

export async function listPlans(tx: TenantTx, ctx: TenantContext, archived: boolean) {
  const families = await familyTree(tx);
  const rows = await findPlans(tx, inDossier(ctx), archived ? {} : { isActive: true });
  return { items: rows.map((row) => presentPlan(row, families)) };
}

const show = async (tx: TenantTx, ctx: TenantContext, id: string): Promise<View> =>
  presentPlan(await findPlan(tx, inDossier(ctx), id), await familyTree(tx));

async function checkLadders(tx: TenantTx, ladders: readonly Ladder[]): Promise<void> {
  const defect = ladderDefect(ladders);
  if (defect) throw invalidField(defect.path, defect.code);
  const families = await familyTree(tx);
  const unknown = ladders.findIndex((l) => l.familyId !== null && !families.has(l.familyId));
  if (unknown >= 0) throw invalidField(`ladders.${unknown}.familyId`, 'unknown');
}

const auditable = (row: PlanRow): Prisma.InputJsonValue => ({
  code: row.code,
  name: row.name,
  isActive: row.isActive,
  basis: row.basis,
  tierMode: row.tierMode,
  ladders: termsOf(row).ladders.map((l) => ({ ...l, tiers: l.tiers.map((t) => ({ ...t })) })),
});

export async function createPlan(
  tx: TenantTx,
  request: TenantContext,
  body: z.output<Bodies['create']['body']>,
): Promise<View> {
  const ctx = inDossier(request);
  await checkLadders(tx, body.ladders);
  const { id } = await onConstraint(
    tx.commissionPlan.create({
      data: {
        tenantId: ctx.tenantId,
        dossierId: ctx.dossierId,
        code: body.code,
        name: body.name,
        basis: body.basis,
        tierMode: body.tierMode,
        validFrom: toDbDate(ctx.fiscalDate),
      },
    }),
    { P2002: new AppError('resource.already_exists') },
  );
  await replaceTiers(tx, ctx, id, body.ladders);
  await recordAudit(tx, request, {
    action: 'commissions.plan.created',
    entityType: 'commission_plan',
    entityId: id,
    after: auditable(await findPlan(tx, ctx, id)),
  });
  return show(tx, request, id);
}

export async function updatePlan(
  tx: TenantTx,
  request: TenantContext,
  id: string,
  { version, ladders, archived, ...changes }: z.output<Bodies['update']['body']>,
): Promise<View> {
  const ctx = inDossier(request);
  const before = await findPlan(tx, ctx, id);
  if (ladders) await checkLadders(tx, ladders);
  const { count } = await tx.commissionPlan.updateMany({
    where: { id, dossierId: ctx.dossierId, version },
    data: {
      ...(changes.name === undefined ? {} : { name: changes.name }),
      ...(changes.basis === undefined ? {} : { basis: changes.basis }),
      ...(changes.tierMode === undefined ? {} : { tierMode: changes.tierMode }),
      ...(archived === undefined ? {} : { isActive: !archived }),
      version: { increment: 1 },
    },
  });
  if (count !== 1) throw new AppError('resource.version_conflict');
  if (ladders) await replaceTiers(tx, ctx, id, ladders);
  if (archived) {
    const today = toDbDate(ctx.fiscalDate);
    // Somebody who would start later never does.
    await tx.commissionAssignment.deleteMany({
      where: { dossierId: ctx.dossierId, planId: id, validFrom: { gt: today } },
    });
    await tx.commissionAssignment.updateMany({
      where: {
        dossierId: ctx.dossierId,
        planId: id,
        OR: [{ validTo: null }, { validTo: { gt: today } }],
      },
      data: { validTo: today },
    });
  }
  await recordAudit(tx, request, {
    action: 'commissions.plan.updated',
    entityType: 'commission_plan',
    entityId: id,
    before: auditable(before),
    after: auditable(await findPlan(tx, ctx, id)),
  });
  return show(tx, request, id);
}

const overlaps = () => invalidField('validFrom', 'already_on_plan');

export async function assignRep(
  tx: TenantTx,
  request: TenantContext,
  planId: string,
  body: z.output<Bodies['assign']['body']>,
): Promise<View> {
  const ctx = inDossier(request);
  const plan = await findPlan(tx, ctx, planId);
  if (!plan.isActive) {
    throw new AppError('resource.invalid_state', { params: { status: 'ARCHIVED' } });
  }
  const validTo = body.validTo ?? null;
  if (validTo !== null && validTo < body.validFrom) throw invalidField('validTo', 'before_start');
  const { id } = await onConstraint(
    tx.commissionAssignment.create({
      data: {
        tenantId: ctx.tenantId,
        dossierId: ctx.dossierId,
        planId,
        salesRepId: body.salesRepId,
        validFrom: toDbDate(body.validFrom),
        validTo: validTo && toDbDate(validTo),
        monthlyTarget: body.monthlyTarget ? toDb(D(body.monthlyTarget)) : null,
      },
    }),
    { P2002: overlaps(), P2003: invalidField('salesRepId', 'unknown'), overlap: overlaps() },
  );
  await recordAudit(tx, request, {
    action: 'commissions.rep.assigned',
    entityType: 'commission_assignment',
    entityId: id,
    after: { plan: plan.code, ...body },
  });
  return show(tx, request, planId);
}

export async function updateAssignment(
  tx: TenantTx,
  request: TenantContext,
  { id: planId, assignmentId }: z.output<Bodies['updateAssignment']['params']>,
  body: z.output<Bodies['updateAssignment']['body']>,
): Promise<View> {
  const ctx = inDossier(request);
  const row = await tx.commissionAssignment.findFirst({
    where: { id: assignmentId, planId, dossierId: ctx.dossierId },
  });
  if (!row) throw notFound();
  if (body.validTo && body.validTo < isoDate(row.validFrom)) {
    throw invalidField('validTo', 'before_start');
  }
  await onConstraint(
    tx.commissionAssignment.update({
      where: { tenantId_id: { tenantId: ctx.tenantId, id: assignmentId } },
      data: {
        ...(body.validTo === undefined ? {} : { validTo: body.validTo && toDbDate(body.validTo) }),
        ...(body.monthlyTarget === undefined
          ? {}
          : { monthlyTarget: body.monthlyTarget ? toDb(D(body.monthlyTarget)) : null }),
      },
    }),
    { overlap: invalidField('validTo', 'already_on_plan') },
  );
  const text = (value: typeof row.monthlyTarget) => value && toAmount(value.toFixed());
  await recordAudit(tx, request, {
    action: 'commissions.assignment.updated',
    entityType: 'commission_assignment',
    entityId: assignmentId,
    before: {
      validTo: row.validTo && isoDate(row.validTo),
      monthlyTarget: text(row.monthlyTarget),
    },
    after: { ...body },
  });
  return show(tx, request, planId);
}
