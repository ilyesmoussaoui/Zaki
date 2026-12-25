import { isOpen, type api } from '@zaki/contracts';
import { z } from 'zod';
import { Prisma, recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  ancestry,
  D,
  dateColumn,
  dateText,
  familyTree,
  findProducts,
  invalidField,
  matchesText,
  notFound,
  pageOf,
  round4,
  text4,
  toBaseQuantity,
  ZERO,
} from '../../catalog-colisage/index.js';
import type { InventoryDeps } from '../ports.js';
import * as repo from '../repository.js';
import { placeKey, type Place } from '../repository.js';
import { accessOf, requireAccess } from './access.js';
import { post } from './ledger.js';
import { lotRefOf } from './levels.js';
import { lotOfEntry } from './lots/strategy.js';

type Summary = z.input<typeof api.inventoryCountSummary>;
type Line = z.input<typeof api.inventoryCountLine>;
type Row = Prisma.InventoryCountGetPayload<object>;

const countsByLot = (ctx: TenantContext) => isOpen({ module: 'batch_fefo' }, ctx.entitlements);

async function summaries(tx: TenantTx, rows: readonly Row[]): Promise<Map<string, Summary>> {
  const ids = rows.map((row) => row.id);
  const counts = await tx.$queryRaw<{ count_id: string; lines: number; counted: number }[]>`
    SELECT count_id, count(*)::int AS lines, count(counted_quantity)::int AS counted
      FROM inventory_count_lines
     WHERE tenant_id = (SELECT zaki_current_tenant()) AND count_id = ANY(${ids}::uuid[])
     GROUP BY count_id`;
  const by = new Map(counts.map((row) => [row.count_id, row]));
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        number: row.number,
        warehouseId: row.warehouseId,
        status: row.status,
        countDate: dateText(row.countDate),
        isPartial: row.isPartial,
        notes: row.notes,
        lineCount: by.get(row.id)?.lines ?? 0,
        countedCount: by.get(row.id)?.counted ?? 0,
        version: row.version,
      },
    ]),
  );
}

async function find(tx: TenantTx, ctx: TenantContext, id: string): Promise<Row> {
  const { dossierId } = inDossier(ctx);
  const row = await tx.inventoryCount.findFirst({ where: { id, dossierId } });
  const access = await accessOf(tx, ctx.identity.userId);
  if (!row || (access && !access.has(row.warehouseId))) throw notFound();
  return row;
}
async function load(tx: TenantTx, ctx: TenantContext, id: string): Promise<Summary> {
  const found = (await summaries(tx, [await find(tx, ctx, id)])).get(id);
  if (!found) throw notFound();
  return found;
}
/** Locks the sheet, so nobody types into it while it is being validated. */
async function open(tx: TenantTx, ctx: TenantContext, id: string): Promise<Row> {
  await tx.$queryRaw`
    SELECT id FROM inventory_counts
     WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
  const row = await find(tx, ctx, id);
  if (row.status === 'VALIDATED' || row.status === 'DISCARDED') {
    throw new AppError('resource.invalid_state');
  }
  return row;
}

export const listCounts = (
  deps: InventoryDeps,
  query: z.output<typeof api.inventoryCounts.list.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { dossierId } = inDossier(ctx);
    const access = await accessOf(tx, ctx.identity.userId);
    const rows = await tx.inventoryCount.findMany({
      where: {
        dossierId,
        ...(access ? { warehouseId: { in: [...access.keys()] } } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.cursor === undefined ? {} : { id: { lt: decodeCursor(z.uuid(), query.cursor) } }),
        ...(query.q
          ? {
              OR: [
                { number: { contains: query.q, mode: 'insensitive' as const } },
                { notes: { contains: query.q, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      // Ids are UUIDv7, so this is newest first.
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const all = await summaries(tx, rows);
    const page = pageOf(
      rows,
      query.limit,
      (row) => all.get(row.id),
      (row) => encodeCursor(row.id),
    );
    return { ...page, items: page.items.filter((item) => item !== undefined) };
  });

export const getCount = (deps: InventoryDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => load(tx, ctx, id));

export async function createCount(
  input: z.output<typeof api.inventoryCounts.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Summary> {
  const at = inDossier(ctx);
  const { warehouseId, only } = input;
  await requireAccess(tx, at, [{ warehouseId, right: null }]);
  const conditions = [Prisma.sql`p.tenant_id = ${at.tenantId}::uuid`, Prisma.sql`p.kind = 'GOODS'`];
  if (only?.familyId) {
    const tree = await familyTree(tx);
    if (!tree.has(only.familyId)) throw invalidField('only.familyId', 'unknown');
    const { familyId } = only;
    const inside = [...tree.keys()].filter((id) => ancestry(id, tree).includes(familyId));
    conditions.push(Prisma.sql`p.family_id = ANY(${inside}::uuid[])`);
  }
  if (only?.productIds) {
    conditions.push(Prisma.sql`p.id = ANY(${only.productIds}::uuid[])`);
  } else {
    conditions.push(Prisma.sql`s.on_hand <> 0`);
  }
  const { id } = await tx.inventoryCount.create({
    data: {
      ...{ tenantId: at.tenantId, dossierId: at.dossierId },
      warehouseId,
      status: 'COUNTING',
      countDate: dateColumn(ctx.fiscalDate),
      isPartial: only !== undefined,
      notes: input.notes ?? null,
      createdAt: ctx.now,
    },
    select: { id: true },
  });
  // With lots, one line for each. Without them, the lots of a product are one figure.
  const place = countsByLot(ctx) ? Prisma.sql`l.lot_id` : Prisma.sql`NULL::uuid`;
  const added = await tx.$executeRaw`
    INSERT INTO inventory_count_lines
           (tenant_id, dossier_id, id, count_id, product_id, lot_id, expected_quantity, unit_cost)
    SELECT p.tenant_id, ${at.dossierId}::uuid, uuidv7(), ${id}::uuid, p.id, s.lot_id,
           coalesce(s.on_hand, 0), coalesce(c.pmp, 0)
      FROM products p
      LEFT JOIN LATERAL (
        SELECT ${place} AS lot_id, sum(l.quantity_on_hand) AS on_hand FROM stock_levels l
         WHERE l.tenant_id = p.tenant_id AND l.dossier_id = ${at.dossierId}::uuid
           AND l.warehouse_id = ${warehouseId}::uuid AND l.product_id = p.id
         GROUP BY 1 HAVING sum(l.quantity_on_hand) <> 0) s ON true
      LEFT JOIN product_costs c ON c.tenant_id = p.tenant_id AND c.dossier_id = ${at.dossierId}::uuid
            AND c.product_id = p.id
     WHERE ${Prisma.join(conditions, ' AND ')} ORDER BY p.sku`;
  if (only?.productIds && added < new Set(only.productIds).size && !only.familyId) {
    throw invalidField('only.productIds', 'unknown');
  }
  return load(tx, ctx, id);
}

interface LineRow {
  id: string;
  product_id: string;
  sku: string;
  name_fr: string;
  name_ar: string | null;
  unit_code: string;
  lot_id: string | null;
  lot_number: string | null;
  expiry_date: Date | null;
  expected_quantity: Prisma.Decimal;
  counted_quantity: Prisma.Decimal | null;
  unit_cost: Prisma.Decimal;
  note: string | null;
}

export const listLines = (
  deps: InventoryDeps,
  id: string,
  query: z.output<typeof api.inventoryCounts.lines.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    await find(tx, ctx, id);
    // Who counts must not know what the computer expects, or they will find exactly that.
    const seesExpected = ctx.can('inventory.count.validate');
    const conditions = [
      Prisma.sql`i.tenant_id = ${ctx.tenantId}::uuid`,
      Prisma.sql`i.count_id = ${id}::uuid`,
    ];
    if (query.show === 'missing') conditions.push(Prisma.sql`i.counted_quantity IS NULL`);
    if (query.show === 'different') {
      if (!seesExpected) throw new AppError('auth.forbidden');
      conditions.push(Prisma.sql`i.counted_quantity <> i.expected_quantity`);
    }
    if (query.q) conditions.push(matchesText(query.q));
    if (query.cursor !== undefined) {
      const [sku, line] = decodeCursor(z.tuple([z.string(), z.uuid()]), query.cursor);
      conditions.push(Prisma.sql`(p.sku, i.id) > (${sku}, ${line}::uuid)`);
    }
    const rows = await tx.$queryRaw<LineRow[]>`
      SELECT i.id, i.product_id, p.sku, p.name_fr, p.name_ar, u.code AS unit_code,
             i.lot_id, b.lot_number, b.expiry_date,
             i.expected_quantity, i.counted_quantity, i.unit_cost, i.note
        FROM inventory_count_lines i
        JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
        JOIN units u ON u.tenant_id = p.tenant_id AND u.id = p.base_unit_id
        LEFT JOIN product_lots b ON b.tenant_id = i.tenant_id AND b.id = i.lot_id
       WHERE ${Prisma.join(conditions, ' AND ')} ORDER BY p.sku, i.id LIMIT ${query.limit + 1}`;
    const seesCost = ctx.can('inventory.cost.read');
    return pageOf(
      rows,
      query.limit,
      (row): Line => {
        const difference =
          row.counted_quantity && D(row.counted_quantity).minus(D(row.expected_quantity));
        return {
          id: row.id,
          productId: row.product_id,
          sku: row.sku,
          nameFr: row.name_fr,
          nameAr: row.name_ar,
          unitCode: row.unit_code,
          lot: lotRefOf(row.lot_id, row.lot_number, row.expiry_date),
          expectedQuantity: seesExpected ? row.expected_quantity.toFixed(4) : null,
          countedQuantity: row.counted_quantity?.toFixed(4) ?? null,
          difference: seesExpected && difference ? text4(difference) : null,
          differenceValue:
            seesExpected && seesCost && difference
              ? text4(round4(difference.mul(D(row.unit_cost))))
              : null,
          note: row.note,
        };
      },
      (row) => encodeCursor([row.sku, row.id]),
    );
  });

export const saveLines = (
  deps: InventoryDeps,
  id: string,
  lines: z.output<typeof api.inventoryCounts.saveLines.body>['lines'],
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const count = await open(tx, ctx, id);
    const at = inDossier(ctx);
    const products = new Map(
      (
        await findProducts(
          tx,
          lines.map((line) => line.productId),
        )
      ).map((row) => [row.id, row]),
    );
    const measured = lines.map((line, index) => {
      const product = products.get(line.productId);
      if (product?.kind !== 'GOODS') throw invalidField(`lines.${index}.productId`, 'unknown');
      if (line.counted === null) return { ...line, total: null };
      const total = line.counted.reduce((sum, part, j) => {
        const path = `lines.${index}.counted.${j}`;
        const packaging = product.productPackagings.find((k) => k.id === part.packagingId);
        if (!packaging) throw invalidField(`${path}.packagingId`, 'unknown');
        const factor = { baseQuantity: D(packaging.baseQuantity) };
        const base = toBaseQuantity(D(part.quantity), factor, product.baseUnit);
        if (base === null) throw invalidField(`${path}.quantity`, 'not_whole');
        return sum.plus(base);
      }, ZERO);
      return { ...line, total: text4(total) };
    });
    const seen = new Set<string>();
    const typed: ((typeof measured)[number] & { readonly place: Place })[] = [];
    for (const [index, line] of measured.entries()) {
      const { productId, newLot } = line;
      const named = line.lotId !== undefined || newLot !== undefined;
      // Goods without a lot may be counted as well, so a missing one is not refused.
      const lotId = named
        ? await lotOfEntry(tx, at, { ...line, quantity: D(line.total ?? '0') }, `lines.${index}`)
        : null;
      const place = { warehouseId: count.warehouseId, productId, lotId };
      if (seen.has(placeKey(place))) throw invalidField(`lines.${index}.productId`, 'repeated');
      seen.add(placeKey(place));
      typed.push({ ...line, place });
    }
    const productIds = [...products.keys()];
    const levels = await repo.readLevels(tx, at, { productIds, warehouseIds: [count.warehouseId] });
    const costs = await repo.readCosts(tx, at, productIds);
    const expected = (place: Place) =>
      levels
        .filter(
          (row) =>
            row.productId === place.productId && (!countsByLot(ctx) || row.lotId === place.lotId),
        )
        .reduce((sum, row) => sum.plus(row.onHand), ZERO);
    const existing = new Map(
      (
        await tx.inventoryCountLine.findMany({
          where: { countId: id, productId: { in: productIds } },
          select: { id: true, productId: true, lotId: true },
        })
      ).map((row) => [placeKey({ ...row, warehouseId: count.warehouseId }), row.id]),
    );
    for (const line of typed) {
      const data = {
        expectedQuantity: text4(expected(line.place)),
        unitCost: text4(costs.get(line.productId) ?? ZERO),
        countedQuantity: line.total,
        countedById: line.total === null ? null : ctx.identity.userId,
        countedAt: line.total === null ? null : ctx.now,
        ...(line.note === undefined ? {} : { note: line.note }),
      };
      const own = existing.get(placeKey(line.place));
      if (own) await tx.inventoryCountLine.updateMany({ where: { id: own }, data });
      else {
        // Goods nobody expected in this place join the sheet.
        await tx.inventoryCountLine.create({
          data: {
            ...data,
            ...{ tenantId: at.tenantId, dossierId: at.dossierId },
            countId: id,
            productId: line.productId,
            lotId: line.place.lotId,
            createdAt: ctx.now,
          },
        });
      }
    }
    const missing = await tx.inventoryCountLine.count({
      where: { countId: id, countedQuantity: null },
    });
    await tx.inventoryCount.updateMany({
      where: { id },
      data: { status: missing === 0 ? 'REVIEW' : 'COUNTING', version: { increment: 1 } },
    });
    return load(tx, ctx, id);
  });

export async function validateCount(
  deps: InventoryDeps,
  id: string,
  version: number,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Summary> {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  const count = await open(tx, ctx, id);
  if (count.version !== version) throw new AppError('resource.version_conflict');
  const { warehouseId } = count;
  await requireAccess(tx, v, [
    { warehouseId, right: 'canIssue' },
    { warehouseId, right: 'canReceive' },
  ]);
  const lines = await tx.inventoryCountLine.findMany({
    where: { countId: id },
    include: { product: { select: { sku: true } } },
    orderBy: { productId: 'asc' },
  });
  const missing = lines.filter((line) => line.countedQuantity === null).length;
  if (missing === lines.length || (missing > 0 && !count.isPartial)) {
    throw new AppError('inventory.count_incomplete', { params: { missing } });
  }
  const costs = await repo.readCosts(
    tx,
    v,
    lines.map((line) => line.productId),
  );
  const moves = lines.flatMap((line) => {
    if (line.countedQuantity === null) return [];
    const quantity = D(line.countedQuantity).minus(D(line.expectedQuantity));
    if (quantity.isZero()) return [];
    if (quantity.gt(0) && !costs.has(line.productId)) {
      throw new AppError('inventory.cost_unknown', { params: { sku: line.product.sku } });
    }
    const costing = { kind: 'CURRENT' as const };
    return [{ warehouseId, productId: line.productId, lotId: line.lotId, quantity, costing }];
  });
  const date = v.fiscalDate;
  const legal = await deps.fiscal.allocateNumber(tx, v, {
    documentType: 'INVENTORY_COUNT',
    issueDate: date,
  });
  if (moves.length > 0) {
    await post(
      deps,
      tx,
      v,
      { type: 'INVENTORY_COUNT', date, link: { inventoryCountId: id }, limit: 'ON_HAND' },
      moves,
    );
  }
  await tx.inventoryCount.updateMany({
    where: { id },
    data: {
      status: 'VALIDATED',
      countDate: dateColumn(date),
      number: legal.number,
      seriesId: legal.seriesId,
      numberValue: legal.numberValue,
      validatedAt: v.now,
      validatedById: v.userId,
      version: { increment: 1 },
    },
  });
  const after = await load(tx, ctx, id);
  await recordAudit(tx, ctx, {
    action: 'inventory.count.validated',
    entityType: 'inventory_count',
    entityId: id,
    after: { ...after, differences: moves.length },
  });
  return after;
}

export const discardCount = (
  deps: InventoryDeps,
  id: string,
  version: number,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const count = await open(tx, ctx, id);
    if (count.version !== version) throw new AppError('resource.version_conflict');
    await tx.inventoryCount.updateMany({
      where: { id },
      data: { status: 'DISCARDED', version: { increment: 1 } },
    });
    await recordAudit(tx, ctx, {
      action: 'inventory.count.discarded',
      entityType: 'inventory_count',
      entityId: id,
    });
    return load(tx, ctx, id);
  });
