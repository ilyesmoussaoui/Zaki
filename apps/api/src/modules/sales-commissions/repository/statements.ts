import { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import type { Accrual } from '../domain/statement.js';
import { dec, isoDate, toDb, toDbDate } from './convert.js';
import { repParts } from './plans.js';

type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;

const terms = z.object({
  basis: z.enum(['COLLECTED_AMOUNT', 'COLLECTED_HT', 'COLLECTED_MARGIN']),
  tierMode: z.enum(['PROGRESSIVE', 'WHOLE']),
  ladders: z.array(
    z.object({
      familyId: z.string().nullable(),
      tiers: z.array(z.object({ from: z.string(), rate: z.string() })),
    }),
  ),
});
/** Kept with a validated month: the terms it was worked out with, and what they gave. */
export const breakdown = z.object({
  terms,
  ladders: z.array(
    z.object({
      familyId: z.string().nullable(),
      base: z.string(),
      amount: z.string(),
      slices: z.array(
        z.object({ from: z.string(), rate: z.string(), base: z.string(), amount: z.string() }),
      ),
    }),
  ),
  /** Each earlier month that changed, with the terms used for it. */
  adjustments: z.array(
    z.object({ month: z.string(), before: z.string(), after: z.string(), terms }),
  ),
});
export type Breakdown = z.infer<typeof breakdown>;

const parts = {
  salesRep: { select: { ...repParts.select, employeeId: true, userId: true } },
  plan: { select: { id: true, code: true, name: true } },
  validatedBy: { select: { fullName: true } },
} satisfies Prisma.CommissionStatementInclude;
export type StatementRow = Prisma.CommissionStatementGetPayload<{ include: typeof parts }>;

/** Oldest month first. */
export const findStatements = (
  tx: TenantTx,
  { dossierId }: Company,
  where: Prisma.CommissionStatementWhereInput = {},
): Promise<StatementRow[]> =>
  tx.commissionStatement.findMany({
    where: { ...where, dossierId },
    include: parts,
    orderBy: [{ periodStart: 'asc' }, { id: 'asc' }],
  });

const accrualFields = {
  salesRepId: true,
  planId: true,
  allocationId: true,
  salesDocumentId: true,
  familyId: true,
  collectedOn: true,
  occurredOn: true,
  collectedAmount: true,
  baseAmount: true,
} as const;
export interface StoredAccrual extends Accrual {
  readonly salesRepId: string;
  readonly planId: string;
}

export async function findAccruals(
  tx: TenantTx,
  { dossierId }: Company,
  where: Prisma.CommissionAccrualWhereInput,
): Promise<StoredAccrual[]> {
  const rows = await tx.commissionAccrual.findMany({
    where: { ...where, dossierId },
    select: accrualFields,
    orderBy: [{ occurredOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map((r) => ({
    salesRepId: r.salesRepId,
    planId: r.planId,
    allocationId: r.allocationId,
    documentId: r.salesDocumentId ?? '',
    familyId: r.familyId,
    collectedOn: isoDate(r.collectedOn),
    occurredOn: isoDate(r.occurredOn),
    collected: dec(r.collectedAmount),
    base: dec(r.baseAmount),
  }));
}

export async function insertAccruals(
  tx: TenantTx,
  ctx: Company,
  owner: {
    readonly salesRepId: string;
    readonly planId: string;
    readonly statementId: string;
  },
  rows: readonly Accrual[],
): Promise<void> {
  await tx.commissionAccrual.createMany({
    data: rows.map((r) => ({
      tenantId: ctx.tenantId,
      dossierId: ctx.dossierId,
      ...owner,
      allocationId: r.allocationId,
      salesDocumentId: r.documentId,
      familyId: r.familyId,
      collectedOn: toDbDate(r.collectedOn),
      occurredOn: toDbDate(r.occurredOn),
      collectedAmount: toDb(r.collected),
      baseAmount: toDb(r.base),
    })),
  });
}
