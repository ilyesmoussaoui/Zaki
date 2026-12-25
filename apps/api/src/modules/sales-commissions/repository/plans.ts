import type { api } from '@zaki/contracts';
import { toAmount } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import type { familyTree } from '../../catalog-colisage/index.js';
import type { Ladder, Terms } from '../domain/scale.js';
import { notFound } from '../failures.js';
import { dec, isoDate, toDbDate } from './convert.js';

export type Families = Awaited<ReturnType<typeof familyTree>>;
type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;

export const repParts = { select: { id: true, code: true, fullName: true } } as const;
const parts = {
  commissionTiers: { orderBy: { position: 'asc' } },
  commissionAssignments: {
    include: { salesRep: repParts },
    orderBy: [{ salesRep: { fullName: 'asc' } }, { validFrom: 'asc' }],
  },
} satisfies Prisma.CommissionPlanInclude;
export type PlanRow = Prisma.CommissionPlanGetPayload<{ include: typeof parts }>;

export const findPlans = (
  tx: TenantTx,
  { dossierId }: Company,
  where: Prisma.CommissionPlanWhereInput = {},
): Promise<PlanRow[]> =>
  tx.commissionPlan.findMany({
    where: { ...where, dossierId },
    include: parts,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });

export async function findPlan(tx: TenantTx, ctx: Company, id: string): Promise<PlanRow> {
  const [row] = await findPlans(tx, ctx, { id });
  if (!row) throw notFound();
  return row;
}

export function termsOf(row: PlanRow): Terms {
  const ladders = Map.groupBy(row.commissionTiers, (t) => t.familyId);
  return {
    basis: row.basis,
    tierMode: row.tierMode,
    ladders: [...ladders].map(([familyId, tiers]) => ({
      familyId,
      tiers: tiers.map((t) => ({
        from: toAmount(dec(t.amountFrom)),
        rate: toAmount(dec(t.rate)),
      })),
    })),
  };
}

export function familyRef(families: Families, id: string | null) {
  if (id === null) return null;
  const family = families.get(id);
  return { id, nameFr: family?.nameFr ?? '', nameAr: family?.nameAr ?? null };
}

export const presentPlan = (
  row: PlanRow,
  families: Families,
): z.input<typeof api.commissionPlan> => ({
  id: row.id,
  code: row.code,
  name: row.name,
  basis: row.basis,
  tierMode: row.tierMode,
  ladders: termsOf(row).ladders.map(({ familyId, tiers }) => ({
    family: familyRef(families, familyId),
    tiers: [...tiers],
  })),
  assignments: row.commissionAssignments.map((a) => ({
    id: a.id,
    rep: a.salesRep,
    validFrom: isoDate(a.validFrom),
    validTo: a.validTo && isoDate(a.validTo),
    monthlyTarget: a.monthlyTarget && toAmount(dec(a.monthlyTarget)),
  })),
  archived: !row.isActive,
  version: row.version,
});

/** Positions run through the whole plan, so the scales come back in the order they were typed. */
export async function replaceTiers(
  tx: TenantTx,
  ctx: Company,
  planId: string,
  ladders: readonly Ladder[],
): Promise<void> {
  await tx.commissionTier.deleteMany({ where: { dossierId: ctx.dossierId, planId } });
  const rows = ladders.flatMap(({ familyId, tiers }) =>
    tiers.map((tier, i) => ({
      familyId,
      amountFrom: tier.from,
      amountTo: tiers[i + 1]?.from ?? null,
      rate: tier.rate,
    })),
  );
  await tx.commissionTier.createMany({
    data: rows.map((row, position) => ({
      ...row,
      tenantId: ctx.tenantId,
      dossierId: ctx.dossierId,
      planId,
      position,
    })),
  });
}

/** Assignments in force at some time between two days. */
export const findAssignments = (
  tx: TenantTx,
  { dossierId }: Company,
  period: { readonly from: string; readonly to: string },
  salesRepId?: string,
) =>
  tx.commissionAssignment.findMany({
    where: {
      dossierId,
      ...(salesRepId ? { salesRepId } : {}),
      validFrom: { lte: toDbDate(period.to) },
      OR: [{ validTo: null }, { validTo: { gte: toDbDate(period.from) } }],
    },
    orderBy: { validFrom: 'asc' },
  });
export type AssignmentRow = Awaited<ReturnType<typeof findAssignments>>[number];
