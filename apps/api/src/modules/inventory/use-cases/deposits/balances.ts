import type { api } from '@zaki/contracts';
import { z } from 'zod';
import { Prisma, type TenantTx } from '../../../../platform/database/index.js';
import {
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateText,
  notFound,
  pageOf,
  text4,
  ZERO,
  type Exact,
} from '../../../catalog-colisage/index.js';
import { matching } from '../../../partners/index.js';
import type { DepositDeps } from '../../ports.js';
import type { Company } from '../../repository.js';

type Partner = z.input<typeof api.partnerDeposits>;
type Movement = z.input<typeof api.depositMovement>;

export interface Held {
  readonly quantity: Exact;
  readonly amount: Exact;
}
export async function readHeld(
  tx: TenantTx,
  at: Company,
  partnerId: string,
): Promise<Map<string, Held>> {
  const rows = await tx.packagingDepositBalance.findMany({
    where: { dossierId: at.dossierId, partnerId },
  });
  return new Map(
    rows.map((row) => [row.returnableId, { quantity: D(row.quantity), amount: D(row.amount) }]),
  );
}

/** Adds signed quantities and amounts. The caller has locked the company, so nothing else writes. */
export async function addToBalances(
  tx: TenantTx,
  at: Company & { readonly now: Date },
  partnerId: string,
  changes: readonly (Held & { readonly returnableId: string })[],
): Promise<void> {
  for (const { returnableId, quantity, amount } of changes) {
    const key = { dossierId: at.dossierId, partnerId, returnableId };
    await tx.packagingDepositBalance.createMany({
      data: [{ ...key, tenantId: at.tenantId, createdAt: at.now }],
      skipDuplicates: true,
    });
    await tx.packagingDepositBalance.updateMany({
      where: key,
      data: {
        quantity: { increment: text4(quantity) },
        amount: { increment: text4(amount) },
        updatedAt: at.now,
      },
    });
  }
}

// Reading ------------------------------------------------------------------------------

export async function partnerBalance(
  tx: TenantTx,
  dossierId: string,
  id: string,
): Promise<Partner> {
  const partner = await tx.partner.findFirst({ where: { id } });
  if (!partner) throw notFound();
  const rows = await tx.packagingDepositBalance.findMany({
    where: { dossierId, partnerId: id, OR: [{ quantity: { not: 0 } }, { amount: { not: 0 } }] },
    include: { returnable: true },
    orderBy: { returnable: { code: 'asc' } },
  });
  return {
    partnerId: partner.id,
    partnerCode: partner.code,
    partnerName: partner.legalName,
    isClient: partner.isCustomer,
    isSupplier: partner.isSupplier,
    amount: text4(rows.reduce((sum, row) => sum.plus(D(row.amount)), ZERO)),
    items: rows.map((row) => ({
      returnableId: row.returnableId,
      code: row.returnable.code,
      nameFr: row.returnable.nameFr,
      nameAr: row.returnable.nameAr,
      quantity: row.quantity.toFixed(4),
      amount: row.amount.toFixed(4),
    })),
  };
}

export const ofPartner = (deps: DepositDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => partnerBalance(tx, inDossier(ctx).dossierId, id));

export const listBalances = (
  deps: DepositDeps,
  query: z.output<typeof api.packagingDeposits.balances.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { dossierId } = inDossier(ctx);
    const quantity = { all: { not: 0 }, ours: { gt: 0 }, theirs: { lt: 0 } }[query.show];
    const partners = await tx.partner.findMany({
      where: {
        packagingDepositBalances: {
          some: {
            dossierId,
            quantity,
            ...(query.returnableId ? { returnableId: query.returnableId } : {}),
          },
        },
        AND: [
          query.q ? matching(query.q) : {},
          ...(query.cursor === undefined ? [] : [after(query.cursor)]),
        ],
      },
      select: { id: true, legalName: true },
      orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    const page = pageOf(
      partners,
      query.limit,
      (row) => row.id,
      (row) => encodeCursor([row.legalName, row.id]),
    );
    const items: Partner[] = [];
    for (const id of page.items) items.push(await partnerBalance(tx, dossierId, id));
    return { ...page, items };
  });
function after(cursor: string): Prisma.PartnerWhereInput {
  const [name, id] = decodeCursor(z.tuple([z.string(), z.uuid()]), cursor);
  return { OR: [{ legalName: { gt: name } }, { legalName: name, id: { gt: id } }] };
}

const parts = {
  partner: { select: { legalName: true } },
  returnable: true,
  createdBy: { select: { fullName: true } },
  salesDocument: { select: { number: true } },
  purchaseDocument: { select: { number: true } },
  packagingDepositMovementsAsReverses: { select: { id: true } },
} satisfies Prisma.PackagingDepositMovementInclude;

const present = (
  row: Prisma.PackagingDepositMovementGetPayload<{ include: typeof parts }>,
): Movement => ({
  id: row.id,
  partnerId: row.partnerId,
  partnerName: row.partner.legalName,
  returnableId: row.returnableId,
  code: row.returnable.code,
  nameFr: row.returnable.nameFr,
  nameAr: row.returnable.nameAr,
  flow: row.flow,
  quantity: row.quantity.toFixed(4),
  unitDeposit: row.unitDeposit.toFixed(4),
  amount: row.amount.toFixed(4),
  date: dateText(row.occurredOn),
  reference: row.salesDocument?.number ?? row.purchaseDocument?.number ?? null,
  salesDocumentId: row.salesDocumentId,
  purchaseDocumentId: row.purchaseDocumentId,
  note: row.note,
  reversesId: row.reversesId,
  reversedById: row.packagingDepositMovementsAsReverses[0]?.id ?? null,
  createdBy: row.createdBy?.fullName ?? null,
  createdAt: row.createdAt.toISOString(),
});

export const readMovements = async (
  tx: TenantTx,
  where: Prisma.PackagingDepositMovementWhereInput,
  take?: number,
) =>
  (
    await tx.packagingDepositMovement.findMany({
      where,
      include: parts,
      // Ids are UUIDv7, so this is newest first.
      orderBy: { id: 'desc' },
      ...(take === undefined ? {} : { take }),
    })
  ).map(present);

export const listMovements = (
  deps: DepositDeps,
  query: z.output<typeof api.packagingDeposits.movements.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const rows = await readMovements(
      tx,
      {
        dossierId: inDossier(ctx).dossierId,
        ...(query.partnerId ? { partnerId: query.partnerId } : {}),
        ...(query.returnableId ? { returnableId: query.returnableId } : {}),
        occurredOn: {
          ...(query.from ? { gte: dateColumn(query.from) } : {}),
          ...(query.to ? { lte: dateColumn(query.to) } : {}),
        },
        ...(query.q ? { partner: matching(query.q) } : {}),
        ...(query.cursor === undefined ? {} : { id: { lt: decodeCursor(z.uuid(), query.cursor) } }),
      },
      query.limit + 1,
    );
    return pageOf(
      rows,
      query.limit,
      (row) => row,
      (row) => encodeCursor(row.id),
    );
  });
