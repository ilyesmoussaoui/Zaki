import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import type { TenantContext } from '../../../platform/kernel/index.js';
import { ancestry } from '../domain/margin.js';
import type { CatalogDeps } from '../ports.js';
import { amountOrNull } from '../presenter.js';
import { familyTree } from '../repository.js';
import { alreadyExists, given, invalidField, notFound, onConstraint } from '../support.js';

type FamilyRow = {
  id: string;
  code: string;
  nameFr: string;
  nameAr: string | null;
  parentId: string | null;
  minMarginRate: { toString(): string } | null;
};

// Units and brands ---------------------------------------------------------------------

export const listUnits = (deps: CatalogDeps, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => ({
    items: await tx.unit.findMany({ orderBy: { code: 'asc' } }),
  }));

export async function createUnit(
  input: z.output<typeof api.units.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  return onConstraint(tx.unit.create({ data: { ...input, tenantId: ctx.tenantId } }), {
    duplicate: alreadyExists('code'),
  });
}

export const listBrands = (deps: CatalogDeps, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => ({
    items: await tx.brand.findMany({ orderBy: { name: 'asc' } }),
  }));

export async function createBrand(input: { name: string }, ctx: TenantContext, tx: TenantTx) {
  return onConstraint(tx.brand.create({ data: { name: input.name, tenantId: ctx.tenantId } }), {
    duplicate: alreadyExists('name'),
  });
}

// Families -----------------------------------------------------------------------------

const presentFamily = (row: FamilyRow): z.input<typeof api.productFamily> => ({
  id: row.id,
  code: row.code,
  nameFr: row.nameFr,
  nameAr: row.nameAr,
  parentId: row.parentId,
  minMarginRate: amountOrNull(row.minMarginRate),
});

export const listFamilies = (deps: CatalogDeps, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const rows = await tx.productFamily.findMany({ orderBy: { code: 'asc' } });
    const tree = new Map(rows.map((row) => [row.id, row]));
    const depth = new Map(rows.map((row) => [row.id, ancestry(row.id, tree).length]));
    // Array sorting is stable, so families of one level stay in the order of their code.
    rows.sort((a, b) => (depth.get(a.id) ?? 0) - (depth.get(b.id) ?? 0));
    return { items: rows.map(presentFamily) };
  });

async function checkParent(tx: TenantTx, parentId: string | null | undefined, self?: string) {
  if (!parentId) return;
  const tree = await familyTree(tx);
  if (!tree.has(parentId)) throw invalidField('parentId', 'unknown');
  if (self && ancestry(parentId, tree).includes(self)) throw invalidField('parentId', 'loop');
}

export async function createFamily(
  input: z.output<typeof api.productFamilies.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  await checkParent(tx, input.parentId);
  const row = await onConstraint(
    tx.productFamily.create({
      data: {
        tenantId: ctx.tenantId,
        code: input.code,
        nameFr: input.nameFr,
        nameAr: input.nameAr ?? null,
        parentId: input.parentId ?? null,
        minMarginRate: input.minMarginRate ?? null,
      },
    }),
    { duplicate: alreadyExists('code') },
  );
  return presentFamily(row);
}

export async function updateFamily(
  deps: CatalogDeps,
  id: string,
  input: z.output<typeof api.productFamilies.update.body>,
  ctx: TenantContext,
) {
  return deps.db.withTenant(ctx, async (tx) => {
    // Two moves at once could otherwise close a loop that neither of them sees.
    await tx.$queryRaw`
      SELECT id FROM product_families WHERE tenant_id = ${ctx.tenantId}::uuid ORDER BY id FOR NO KEY UPDATE`;
    const before = await tx.productFamily.findFirst({ where: { id } });
    if (!before) throw notFound();
    await checkParent(tx, input.parentId, id);
    await onConstraint(tx.productFamily.updateMany({ where: { id }, data: given(input) }), {
      duplicate: alreadyExists('code'),
    });
    const after = await tx.productFamily.findFirstOrThrow({ where: { id } });
    await recordAudit(tx, ctx, {
      action: 'catalog.family.updated',
      entityType: 'product_family',
      entityId: id,
      before: presentFamily(before),
      after: presentFamily(after),
    });
    return presentFamily(after);
  });
}

// Price tiers --------------------------------------------------------------------------

export const listTiers = (deps: CatalogDeps, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => ({
    items: await tx.priceTier.findMany({ orderBy: [{ position: 'asc' }, { code: 'asc' }] }),
  }));

export async function createTier(
  input: z.output<typeof api.priceTiers.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  return onConstraint(tx.priceTier.create({ data: { ...input, tenantId: ctx.tenantId } }), {
    duplicate: alreadyExists('code'),
  });
}

export async function updateTier(
  deps: CatalogDeps,
  id: string,
  input: z.output<typeof api.priceTiers.update.body>,
  ctx: TenantContext,
) {
  return deps.db.withTenant(ctx, async (tx) => {
    const before = await tx.priceTier.findFirst({ where: { id } });
    if (!before) throw notFound();
    await tx.priceTier.updateMany({ where: { id }, data: given(input) });
    const after = await tx.priceTier.findFirstOrThrow({ where: { id } });
    // The last position is the base price, so moving a tier can change prices.
    await recordAudit(tx, ctx, {
      action: 'catalog.price_tier.updated',
      entityType: 'price_tier',
      entityId: id,
      before: { nameFr: before.nameFr, nameAr: before.nameAr, position: before.position },
      after: { nameFr: after.nameFr, nameAr: after.nameAr, position: after.position },
    });
    return after;
  });
}
