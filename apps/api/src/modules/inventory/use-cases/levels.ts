import type { api } from '@zaki/contracts';
import { z } from 'zod';
import { Prisma, recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  ancestry,
  D,
  dateOrNull,
  familyTree,
  given,
  invalidField,
  matchesText,
  notFound,
  pageOf,
  text4,
} from '../../catalog-colisage/index.js';
import type { InventoryDeps } from '../ports.js';
import { accessOf } from './access.js';

type Level = z.input<typeof api.stockLevel>;
type Movement = z.input<typeof api.stockMovement>;

interface LevelRow {
  id: string;
  sku: string;
  name_fr: string;
  name_ar: string | null;
  unit_code: string;
  min_quantity: Prisma.Decimal;
  on_hand: Prisma.Decimal;
  reserved: Prisma.Decimal;
  in_transit: Prisma.Decimal;
  pmp: Prisma.Decimal | null;
  stock_value: Prisma.Decimal | null;
  places: { warehouseId: string; onHand: string; reserved: string }[] | null;
}

/**
 * One row per product, stock of every visible warehouse added up. With a warehouse chosen, the
 * figures and the minimum are those of that warehouse.
 */
export const listLevels = (
  deps: InventoryDeps,
  query: z.output<typeof api.stock.levels.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { tenantId, dossierId } = inDossier(ctx);
    const access = await accessOf(tx, ctx.identity.userId);
    const { warehouseId, familyId } = query;
    if (warehouseId && access && !access.has(warehouseId)) throw notFound();
    // Between two depots: counted in the value of the company, in no warehouse's stock.
    const inTransit =
      warehouseId || access
        ? Prisma.sql`0::numeric`
        : Prisma.sql`coalesce((SELECT sum(l.quantity_on_hand) FROM stock_levels l
            JOIN warehouses w ON w.tenant_id = l.tenant_id AND w.id = l.warehouse_id
           WHERE l.tenant_id = p.tenant_id AND l.dossier_id = ${dossierId}::uuid
             AND l.product_id = p.id AND w.kind = 'TRANSIT'), 0)`;
    const visible = warehouseId ? [warehouseId] : access ? [...access.keys()] : null;
    const place = visible
      ? Prisma.sql`l.warehouse_id = ANY(${visible}::uuid[])`
      : Prisma.sql`w.kind <> 'TRANSIT'`;
    const conditions = [
      Prisma.sql`p.tenant_id = ${tenantId}::uuid`,
      Prisma.sql`p.kind <> 'SERVICE'`,
      Prisma.sql`(p.status <> 'ARCHIVED' OR s.on_hand <> 0)`,
    ];
    if (query.cursor !== undefined) {
      conditions.push(Prisma.sql`p.sku > ${decodeCursor(z.string(), query.cursor)}`);
    }
    if (query.q) conditions.push(matchesText(query.q));
    if (familyId) {
      const tree = await familyTree(tx);
      const inside = [...tree.keys()].filter((id) => ancestry(id, tree).includes(familyId));
      conditions.push(Prisma.sql`p.family_id = ANY(${inside}::uuid[])`);
    }
    const minimum = warehouseId ? Prisma.sql`coalesce(t.min_quantity, 0)` : Prisma.sql`p.min_stock`;
    const onHand = Prisma.sql`coalesce(s.on_hand, 0)`;
    if (query.show === 'low')
      conditions.push(Prisma.sql`${minimum} > 0 AND ${onHand} <= ${minimum}`);
    if (query.show === 'negative') conditions.push(Prisma.sql`s.worst < 0`);
    const rows = await tx.$queryRaw<LevelRow[]>`
      SELECT p.id, p.sku, p.name_fr, p.name_ar, u.code AS unit_code, ${minimum} AS min_quantity,
             ${onHand} AS on_hand, coalesce(s.reserved, 0) AS reserved, ${inTransit} AS in_transit,
             CASE WHEN c.last_movement_at IS NULL THEN NULL ELSE c.pmp END AS pmp,
             c.stock_value, s.places
        FROM products p
        JOIN units u ON u.tenant_id = p.tenant_id AND u.id = p.base_unit_id
        LEFT JOIN product_costs c ON c.tenant_id = p.tenant_id AND c.dossier_id = ${dossierId}::uuid
              AND c.product_id = p.id
        LEFT JOIN stock_thresholds t ON t.tenant_id = p.tenant_id AND t.product_id = p.id
              AND t.warehouse_id = ${warehouseId ?? null}::uuid
        LEFT JOIN LATERAL (
          SELECT sum(x.on_hand) AS on_hand, sum(x.reserved) AS reserved, min(x.on_hand) AS worst,
                 jsonb_agg(jsonb_build_object('warehouseId', x.warehouse_id, 'onHand', x.on_hand::text,
                                              'reserved', x.reserved::text) ORDER BY x.code)
                   FILTER (WHERE x.on_hand <> 0 OR x.reserved <> 0) AS places
            FROM (SELECT l.warehouse_id, w.code, sum(l.quantity_on_hand) AS on_hand,
                         sum(l.quantity_reserved) AS reserved
                    FROM stock_levels l
                    JOIN warehouses w ON w.tenant_id = l.tenant_id AND w.id = l.warehouse_id
                   WHERE l.tenant_id = p.tenant_id AND l.dossier_id = ${dossierId}::uuid
                     AND l.product_id = p.id AND ${place}
                   GROUP BY l.warehouse_id, w.code) x) s ON true
       WHERE ${Prisma.join(conditions, ' AND ')}
       ORDER BY p.sku LIMIT ${query.limit + 1}`;
    const seesCost = ctx.can('inventory.cost.read');
    return pageOf(
      rows,
      query.limit,
      (row): Level => ({
        ...productRef(row),
        ...figures(D(row.on_hand), D(row.reserved)),
        inTransit: row.in_transit.toFixed(4),
        minQuantity: row.min_quantity.toFixed(4),
        isLow: row.min_quantity.gt(0) && row.on_hand.lte(row.min_quantity),
        warehouses: (row.places ?? []).map((p) => ({
          warehouseId: p.warehouseId,
          ...figures(D(p.onHand), D(p.reserved)),
        })),
        pmp: seesCost ? (row.pmp?.toFixed(4) ?? null) : null,
        stockValue: seesCost ? (row.stock_value?.toFixed(4) ?? null) : null,
      }),
      (row) => encodeCursor(row.sku),
    );
  });

const productRef = (row: {
  id: string;
  sku: string;
  name_fr: string;
  name_ar: string | null;
  unit_code: string;
}) => ({
  productId: row.id,
  sku: row.sku,
  nameFr: row.name_fr,
  nameAr: row.name_ar,
  unitCode: row.unit_code,
});
const figures = (onHand: ReturnType<typeof D>, reserved: ReturnType<typeof D>) => ({
  onHand: text4(onHand),
  reserved: text4(reserved),
  available: text4(onHand.minus(reserved)),
});

// Movements ----------------------------------------------------------------------------

interface MovementRow {
  id: string;
  product_id: string;
  sku: string;
  name_fr: string;
  name_ar: string | null;
  unit_code: string;
  operation_id: string;
  type: Movement['type'];
  reference: string | null;
  warehouse_id: string;
  lot_id: string | null;
  lot_number: string | null;
  expiry_date: Date | null;
  packaging_id: string | null;
  packaging_quantity: Prisma.Decimal | null;
  quantity: Prisma.Decimal;
  quantity_after: Prisma.Decimal | null;
  unit_cost: Prisma.Decimal | null;
  value: Prisma.Decimal | null;
  pmp_after: Prisma.Decimal | null;
  occurred_at: Date;
  line_no: number;
}

/** Rows of the ledger, newest first, with the number of the document behind each. */
export async function movementRows(
  tx: TenantTx,
  tenantId: string,
  conditions: readonly Prisma.Sql[],
  limit: number,
): Promise<MovementRow[]> {
  return tx.$queryRaw<MovementRow[]>`
    SELECT m.id, m.product_id, p.sku, p.name_fr, p.name_ar, u.code AS unit_code, m.operation_id,
           o.type, coalesce(o.number, sd.number, pd.number, st.number, ic.number) AS reference,
           m.warehouse_id, m.lot_id, b.lot_number, b.expiry_date, m.packaging_id, m.packaging_quantity, m.quantity, m.quantity_after,
           m.unit_cost, m.value, m.pmp_after, m.occurred_at, m.line_no
      FROM stock_movements m
      JOIN stock_operations o ON o.tenant_id = m.tenant_id AND o.id = m.operation_id
      JOIN products p ON p.tenant_id = m.tenant_id AND p.id = m.product_id
      JOIN units u ON u.tenant_id = p.tenant_id AND u.id = p.base_unit_id
      JOIN warehouses w ON w.tenant_id = m.tenant_id AND w.id = m.warehouse_id
      LEFT JOIN product_lots b ON b.tenant_id = m.tenant_id AND b.id = m.lot_id
      LEFT JOIN sales_documents sd ON sd.tenant_id = o.tenant_id AND sd.id = o.sales_document_id
      LEFT JOIN purchase_documents pd ON pd.tenant_id = o.tenant_id AND pd.id = o.purchase_document_id
      LEFT JOIN stock_transfers st ON st.tenant_id = o.tenant_id AND st.id = o.transfer_id
      LEFT JOIN inventory_counts ic ON ic.tenant_id = o.tenant_id AND ic.id = o.inventory_count_id
     WHERE ${Prisma.join([Prisma.sql`m.tenant_id = ${tenantId}::uuid`, ...conditions], ' AND ')}
     ORDER BY m.occurred_at DESC, m.operation_id DESC, m.line_no DESC LIMIT ${limit}`;
}

export const lotRefOf = (
  lotId: string | null,
  lotNumber: string | null,
  expiryDate: Date | null,
) =>
  lotId !== null && lotNumber !== null
    ? { lotId, lotNumber, expiryDate: dateOrNull(expiryDate) }
    : null;

export const presentMovement = (row: MovementRow, seesCost: boolean): Movement => ({
  ...productRef({ ...row, id: row.product_id }),
  id: row.id,
  operationId: row.operation_id,
  type: row.type,
  reference: row.reference,
  warehouseId: row.warehouse_id,
  lot: lotRefOf(row.lot_id, row.lot_number, row.expiry_date),
  packagingId: row.packaging_id,
  packagingQuantity: row.packaging_quantity?.toFixed(4) ?? null,
  quantity: row.quantity.toFixed(4),
  quantityAfter: row.quantity_after?.toFixed(4) ?? null,
  unitCost: seesCost ? (row.unit_cost?.toFixed(4) ?? null) : null,
  value: seesCost ? (row.value?.toFixed(4) ?? null) : null,
  pmpAfter: seesCost ? (row.pmp_after?.toFixed(4) ?? null) : null,
  occurredAt: row.occurred_at.toISOString(),
});

const movementCursor = z.tuple([z.iso.datetime(), z.uuid(), z.int()]);

export const listMovements = (
  deps: InventoryDeps,
  query: z.output<typeof api.stock.movements.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { tenantId, dossierId } = inDossier(ctx);
    const access = await accessOf(tx, ctx.identity.userId);
    const conditions = [Prisma.sql`m.dossier_id = ${dossierId}::uuid`];
    conditions.push(
      access
        ? Prisma.sql`m.warehouse_id = ANY(${[...access.keys()]}::uuid[])`
        : Prisma.sql`w.kind <> 'TRANSIT'`,
    );
    if (query.productId) conditions.push(Prisma.sql`m.product_id = ${query.productId}::uuid`);
    if (query.warehouseId) conditions.push(Prisma.sql`m.warehouse_id = ${query.warehouseId}::uuid`);
    if (query.type) conditions.push(Prisma.sql`o.type = ${query.type}::stock_operation_type`);
    if (query.from) conditions.push(Prisma.sql`o.operation_date >= ${query.from}::date`);
    if (query.to) conditions.push(Prisma.sql`o.operation_date <= ${query.to}::date`);
    if (query.q) conditions.push(matchesText(query.q));
    if (query.cursor !== undefined) {
      const [when, operation, line] = decodeCursor(movementCursor, query.cursor);
      conditions.push(
        Prisma.sql`(m.occurred_at, m.operation_id, m.line_no) < (${when}::timestamptz, ${operation}::uuid, ${line}::int)`,
      );
    }
    const rows = await movementRows(tx, tenantId, conditions, query.limit + 1);
    const seesCost = ctx.can('inventory.cost.read');
    return pageOf(
      rows,
      query.limit,
      (row) => presentMovement(row, seesCost),
      (row) => encodeCursor([row.occurred_at.toISOString(), row.operation_id, row.line_no]),
    );
  });

// Minimums -----------------------------------------------------------------------------

export const setThresholds = (
  deps: InventoryDeps,
  productId: string,
  items: z.output<typeof api.stock.setThresholds.body>['items'],
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { tenantId, dossierId } = inDossier(ctx);
    if (!(await tx.product.findFirst({ where: { id: productId }, select: { id: true } }))) {
      throw notFound();
    }
    const known = await tx.warehouse.findMany({
      where: { dossierId, kind: { not: 'TRANSIT' }, id: { in: items.map((i) => i.warehouseId) } },
      select: { id: true },
    });
    const open = new Set(known.map((row) => row.id));
    for (const [index, item] of items.entries()) {
      const fail = (field: string, code: string) => invalidField(`items.${index}.${field}`, code);
      // Taken out once used, so a repeated warehouse is refused as well.
      if (!open.delete(item.warehouseId)) throw fail('warehouseId', 'unknown');
      if (item.maxQuantity && D(item.maxQuantity).lt(item.minQuantity)) {
        throw fail('maxQuantity', 'below_minimum');
      }
    }
    const view = async () =>
      (
        await tx.stockThreshold.findMany({
          where: { dossierId, productId },
          orderBy: { warehouseId: 'asc' },
        })
      ).map((row) => ({
        warehouseId: row.warehouseId,
        minQuantity: row.minQuantity.toFixed(4),
        reorderQuantity: row.reorderQuantity?.toFixed(4) ?? null,
        maxQuantity: row.maxQuantity?.toFixed(4) ?? null,
      }));
    const before = await view();
    await tx.stockThreshold.deleteMany({ where: { dossierId, productId } });
    await tx.stockThreshold.createMany({
      data: items.map((item) => ({
        warehouseId: item.warehouseId,
        minQuantity: item.minQuantity,
        ...given({ reorderQuantity: item.reorderQuantity, maxQuantity: item.maxQuantity }),
        tenantId,
        dossierId,
        productId,
      })),
    });
    const after = await view();
    await recordAudit(tx, ctx, {
      action: 'inventory.thresholds.changed',
      entityType: 'product',
      entityId: productId,
      before,
      after,
    });
    return { items: after };
  });
