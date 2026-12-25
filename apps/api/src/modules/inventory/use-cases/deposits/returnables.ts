import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../../platform/database/index.js';
import { AppError, type TenantContext } from '../../../../platform/kernel/index.js';
import {
  alreadyExists,
  given,
  invalidField,
  notFound,
  onConstraint,
} from '../../../catalog-colisage/index.js';
import type { DepositDeps } from '../../ports.js';

type Returnable = z.input<typeof api.returnable>;

const present = (row: Prisma.ReturnablePackagingGetPayload<object>): Returnable => ({
  id: row.id,
  code: row.code,
  nameFr: row.nameFr,
  nameAr: row.nameAr,
  depositAmount: row.depositAmount.toFixed(4),
  isArchived: row.archivedAt !== null,
  version: row.version,
});

export const listReturnables = (deps: DepositDeps, archived: boolean, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => ({
    items: (
      await tx.returnablePackaging.findMany({
        where: { archivedAt: archived ? { not: null } : null },
        orderBy: { code: 'asc' },
      })
    ).map(present),
  }));

export async function createReturnable(
  input: z.output<typeof api.returnables.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Returnable> {
  const row = await onConstraint(
    tx.returnablePackaging.create({
      data: { ...input, nameAr: input.nameAr ?? null, tenantId: ctx.tenantId },
    }),
    { duplicate: alreadyExists('code') },
  );
  await recordAudit(tx, ctx, {
    action: 'inventory.returnable.created',
    entityType: 'returnable_packaging',
    entityId: row.id,
    after: present(row),
  });
  return present(row);
}

export const updateReturnable = (
  deps: DepositDeps,
  id: string,
  { version, isArchived, ...input }: z.output<typeof api.returnables.update.body>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const before = await tx.returnablePackaging.findFirst({ where: { id } });
    if (!before) throw notFound();
    const { count } = await tx.returnablePackaging.updateMany({
      where: { id, version },
      data: {
        ...given(input),
        ...(isArchived === undefined ? {} : { archivedAt: isArchived ? ctx.now : null }),
        version: { increment: 1 },
      },
    });
    if (count === 0) throw new AppError('resource.version_conflict');
    const after = await tx.returnablePackaging.findFirstOrThrow({ where: { id } });
    await recordAudit(tx, ctx, {
      action: 'inventory.returnable.changed',
      entityType: 'returnable_packaging',
      entityId: id,
      before: present(before),
      after: present(after),
    });
    return present(after);
  });

async function readRules(tx: TenantTx, productId: string) {
  const product = await tx.product.findFirst({
    where: { id: productId },
    include: {
      productPackagings: {
        where: { archivedAt: null },
        include: { productReturnables: { orderBy: { returnableId: 'asc' } } },
        orderBy: { baseQuantity: 'asc' },
      },
    },
  });
  if (!product) throw notFound();
  return {
    packagingIds: product.productPackagings.map((packaging) => packaging.id),
    items: product.productPackagings.flatMap((packaging) =>
      packaging.productReturnables.map((rule) => ({
        packagingId: packaging.id,
        returnableId: rule.returnableId,
        quantity: rule.quantity.toFixed(4),
      })),
    ),
  };
}

export const readProductReturnables = (deps: DepositDeps, productId: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => ({ items: (await readRules(tx, productId)).items }));

export const setProductReturnables = (
  deps: DepositDeps,
  productId: string,
  items: z.output<typeof api.returnables.setOfProduct.body>['items'],
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { packagingIds, items: before } = await readRules(tx, productId);
    const known = new Set(
      (
        await tx.returnablePackaging.findMany({
          where: { id: { in: items.map((item) => item.returnableId) }, archivedAt: null },
          select: { id: true },
        })
      ).map((row) => row.id),
    );
    const seen = new Set<string>();
    for (const [index, { packagingId, returnableId }] of items.entries()) {
      const fail = (field: string, code: string) => invalidField(`items.${index}.${field}`, code);
      if (!packagingIds.includes(packagingId)) throw fail('packagingId', 'unknown');
      if (!known.has(returnableId)) throw fail('returnableId', 'unknown');
      const key = `${packagingId} ${returnableId}`;
      if (seen.has(key)) throw fail('returnableId', 'repeated');
      seen.add(key);
    }
    await tx.productReturnable.deleteMany({
      where: { productPackagingId: { in: packagingIds } },
    });
    await tx.productReturnable.createMany({
      data: items.map(({ packagingId, returnableId, quantity }) => ({
        tenantId: ctx.tenantId,
        productPackagingId: packagingId,
        returnableId,
        quantity,
      })),
    });
    const { items: after } = await readRules(tx, productId);
    await recordAudit(tx, ctx, {
      action: 'inventory.returnables.changed',
      entityType: 'product',
      entityId: productId,
      before,
      after,
    });
    return { items: after };
  });
