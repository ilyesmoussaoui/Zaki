import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import {
  alreadyExists,
  given,
  invalidField,
  notFound,
  onConstraint,
} from '../../catalog-colisage/index.js';
import { consumeQuota, releaseQuota } from '../../entitlements/index.js';
import type { InventoryDeps } from '../ports.js';
import { accessOf, type Access } from './access.js';

type Warehouse = z.input<typeof api.warehouse>;
type Row = Prisma.WarehouseGetPayload<object>;

/** Goods on the road are held in a warehouse of their own, which no list shows. */
const VISIBLE: Prisma.WarehouseWhereInput = { kind: { not: 'TRANSIT' } };

function present(row: Row, access: ReadonlyMap<string, Access> | null): Warehouse {
  if (row.kind === 'TRANSIT') throw new Error('The transit warehouse is never shown');
  const mine = access?.get(row.id) ?? { canIssue: true, canReceive: true };
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    nameAr: row.nameAr,
    kind: row.kind,
    address: row.address,
    isDefault: row.isDefault,
    isArchived: row.archivedAt !== null,
    canIssue: mine.canIssue,
    canReceive: mine.canReceive,
    version: row.version,
  };
}

export const listWarehouses = (deps: InventoryDeps, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { dossierId } = inDossier(ctx);
    const access = await accessOf(tx, ctx.identity.userId);
    const rows = await tx.warehouse.findMany({
      where: { ...VISIBLE, dossierId, ...(access ? { id: { in: [...access.keys()] } } : {}) },
      orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { code: 'asc' }],
    });
    return { items: rows.map((row) => present(row, access)) };
  });

async function load(tx: TenantTx, ctx: TenantContext, id: string): Promise<Row> {
  const { dossierId } = inDossier(ctx);
  const row = await tx.warehouse.findFirst({ where: { ...VISIBLE, id, dossierId } });
  if (!row) throw notFound();
  return row;
}
const slot = (ctx: TenantContext) => ({
  snapshot: ctx.entitlements,
  key: 'max_warehouses' as const,
  fiscalDate: ctx.fiscalDate,
});

export async function createWarehouse(
  input: z.output<typeof api.warehouses.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Warehouse> {
  const { dossierId } = inDossier(ctx);
  await consumeQuota(tx, slot(ctx));
  const { id } = await onConstraint(
    tx.warehouse.create({
      data: {
        tenantId: ctx.tenantId,
        dossierId,
        code: input.code,
        name: input.name,
        nameAr: input.nameAr ?? null,
        kind: input.kind,
        address: input.address ?? null,
        createdAt: ctx.now,
      },
    }),
    { duplicate: alreadyExists('code') },
  );
  const after = present(await load(tx, ctx, id), null);
  await recordAudit(tx, ctx, {
    action: 'inventory.warehouse.created',
    entityType: 'warehouse',
    entityId: id,
    after,
  });
  return after;
}

/** Counts up the version and records the change. */
async function change(
  tx: TenantTx,
  ctx: TenantContext,
  before: Row,
  version: number,
  action: string,
  data: Prisma.WarehouseUncheckedUpdateManyInput,
): Promise<Warehouse> {
  const { count } = await tx.warehouse.updateMany({
    where: { id: before.id, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (count !== 1) throw new AppError('resource.version_conflict');
  const after = present(await load(tx, ctx, before.id), null);
  await recordAudit(tx, ctx, {
    action,
    entityType: 'warehouse',
    entityId: before.id,
    before: present(before, null),
    after,
  });
  return after;
}

export const updateWarehouse = (
  deps: InventoryDeps,
  id: string,
  { version, isDefault, ...input }: z.output<typeof api.warehouses.update.body>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const before = await load(tx, ctx, id);
    if (before.archivedAt) throw new AppError('resource.invalid_state');
    if (isDefault && !before.isDefault) {
      await tx.warehouse.updateMany({
        where: { dossierId: before.dossierId, isDefault: true },
        data: { isDefault: false, version: { increment: 1 } },
      });
    }
    return change(tx, ctx, before, version, 'inventory.warehouse.updated', {
      ...given(input),
      ...(isDefault ? { isDefault } : {}),
    });
  });

export const archiveWarehouse = (
  deps: InventoryDeps,
  id: string,
  version: number,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    // The quota row first, as everywhere. It also makes two archivings wait for each other.
    await releaseQuota(tx, slot(ctx));
    const before = await load(tx, ctx, id);
    if (before.archivedAt) throw new AppError('resource.invalid_state');
    const used = async (): Promise<string | null> => {
      if (before.isDefault) return 'default';
      const { dossierId } = before;
      // Locks the rows, so that no receipt can arrive between this check and the commit.
      const held = await tx.$queryRaw<{ held: boolean }[]>`
        SELECT quantity_on_hand <> 0 OR quantity_reserved <> 0 AS held FROM stock_levels
         WHERE tenant_id = ${ctx.tenantId}::uuid AND dossier_id = ${dossierId}::uuid
           AND warehouse_id = ${id}::uuid ORDER BY id FOR NO KEY UPDATE`;
      if (held.some((row) => row.held)) return 'stock';
      const transfer = await tx.stockTransfer.findFirst({
        where: {
          dossierId,
          status: { in: ['DRAFT', 'IN_TRANSIT', 'PARTIALLY_RECEIVED'] },
          OR: [{ fromWarehouseId: id }, { toWarehouseId: id }],
        },
      });
      if (transfer) return 'transfer';
      const count = await tx.inventoryCount.findFirst({
        where: { dossierId, warehouseId: id, status: { in: ['DRAFT', 'COUNTING', 'REVIEW'] } },
      });
      return count ? 'count' : null;
    };
    const reason = await used();
    if (reason) throw new AppError('resource.in_use', { params: { reason } });
    return change(tx, ctx, before, version, 'inventory.warehouse.archived', {
      archivedAt: ctx.now,
    });
  });

// Rights per warehouse -----------------------------------------------------------------

async function accessRows(tx: TenantTx, ctx: TenantContext, userId: string) {
  const { dossierId } = inDossier(ctx);
  const rows = await tx.userWarehouseAccess.findMany({
    where: { userId, dossierId },
    select: { warehouseId: true, canIssue: true, canReceive: true },
    orderBy: { warehouseId: 'asc' },
  });
  return { items: rows };
}

export const readUserAccess = (deps: InventoryDeps, userId: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => accessRows(tx, ctx, userId));

export const setUserAccess = (
  deps: InventoryDeps,
  userId: string,
  items: z.output<typeof api.warehouses.setUserAccess.body>['items'],
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { dossierId } = inDossier(ctx);
    // Otherwise a limited user could open every warehouse for themselves with an empty list.
    if (userId === ctx.identity.userId && !ctx.identity.isTenantOwner) {
      throw new AppError('auth.rights_exceeded');
    }
    const mine = await accessOf(tx, ctx.identity.userId);
    const ids = items.map((item) => item.warehouseId);
    const known = await tx.warehouse.findMany({
      where: { ...VISIBLE, id: { in: ids }, dossierId },
      select: { id: true },
    });
    const open = new Set(known.map((row) => row.id));
    for (const [index, item] of items.entries()) {
      const path = `items.${index}.warehouseId`;
      if (!open.has(item.warehouseId)) throw invalidField(path, 'unknown');
      if (ids.indexOf(item.warehouseId) !== index) throw invalidField(path, 'repeated');
    }
    if (mine) {
      const above = items.some((item) => {
        const own = mine.get(item.warehouseId);
        return !own || (item.canIssue && !own.canIssue) || (item.canReceive && !own.canReceive);
      });
      if (above || items.length === 0) throw new AppError('auth.rights_exceeded');
    }
    const before = await accessRows(tx, ctx, userId);
    await tx.userWarehouseAccess.deleteMany({ where: { userId, dossierId } });
    await onConstraint(
      tx.userWarehouseAccess.createMany({
        data: items.map((item) => ({ ...item, tenantId: ctx.tenantId, dossierId, userId })),
      }),
      { reference: notFound },
    );
    const after = await accessRows(tx, ctx, userId);
    await recordAudit(tx, ctx, {
      action: 'inventory.warehouse_access.changed',
      entityType: 'user',
      entityId: userId,
      before,
      after,
    });
    return after;
  });
