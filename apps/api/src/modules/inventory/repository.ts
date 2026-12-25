import type { StockOperationRecord } from '@zaki/fiscal-engine';
import { Prisma, type TenantTx } from '../../platform/database/index.js';
import type { DossierContext } from '../../platform/kernel/index.js';
import { D, dateText, text4, ZERO, type Exact } from '../catalog-colisage/index.js';
import type { CostState } from './domain/pmp.js';

export type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;

// Costs --------------------------------------------------------------------------------

/** Current costs, locked until the commit. Products without stock yet get their row here. */
export async function lockCosts(
  tx: TenantTx,
  at: Company,
  productIds: readonly string[],
): Promise<Map<string, CostState>> {
  const ids = [...new Set(productIds)].sort();
  await tx.$executeRaw`
    INSERT INTO product_costs (tenant_id, dossier_id, id, product_id)
    SELECT ${at.tenantId}::uuid, ${at.dossierId}::uuid, uuidv7(), p FROM unnest(${ids}::uuid[]) p
    ON CONFLICT DO NOTHING`;
  const rows = await tx.$queryRaw<
    {
      product_id: string;
      quantity_on_hand: Prisma.Decimal;
      stock_value: Prisma.Decimal;
      pmp: Prisma.Decimal;
    }[]
  >`
    SELECT product_id, quantity_on_hand, stock_value, pmp FROM product_costs
     WHERE tenant_id = ${at.tenantId}::uuid AND dossier_id = ${at.dossierId}::uuid
       AND product_id = ANY(${ids}::uuid[])
     ORDER BY product_id FOR NO KEY UPDATE`;
  return new Map(
    rows.map((r) => [
      r.product_id,
      { quantity: D(r.quantity_on_hand), value: D(r.stock_value), pmp: D(r.pmp) },
    ]),
  );
}

export interface CostUpdate extends CostState {
  readonly productId: string;
  /** Set by a purchase receipt only. */
  readonly lastPurchaseCost: Exact | null;
}
export async function saveCosts(
  tx: TenantTx,
  at: Company,
  rows: readonly CostUpdate[],
  now: Date,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE product_costs c
       SET quantity_on_hand = n.quantity, stock_value = n.value, pmp = n.pmp,
           last_purchase_cost = coalesce(n.last_cost, c.last_purchase_cost),
           last_movement_at = ${now}, updated_at = ${now}
      FROM unnest(${rows.map((r) => r.productId)}::uuid[], ${rows.map((r) => text4(r.quantity))}::numeric[],
                  ${rows.map((r) => text4(r.value))}::numeric[], ${rows.map((r) => text4(r.pmp))}::numeric[],
                  ${rows.map((r) => r.lastPurchaseCost && text4(r.lastPurchaseCost))}::numeric[])
           AS n (product_id, quantity, value, pmp, last_cost)
     WHERE c.tenant_id = ${at.tenantId}::uuid AND c.dossier_id = ${at.dossierId}::uuid
       AND c.product_id = n.product_id`;
}

/** PMP per product. A product that never had stock is absent. */
export async function readCosts(
  tx: TenantTx,
  at: Company,
  productIds: readonly string[],
): Promise<Map<string, Exact>> {
  const rows = await tx.productCost.findMany({
    where: {
      dossierId: at.dossierId,
      productId: { in: [...productIds] },
      lastMovementAt: { not: null },
    },
    select: { productId: true, pmp: true },
  });
  return new Map(rows.map((row) => [row.productId, D(row.pmp)]));
}

// Levels -------------------------------------------------------------------------------

export interface Place {
  readonly warehouseId: string;
  readonly productId: string;
  readonly lotId: string | null;
}
export interface LevelChange extends Place {
  readonly onHand: Exact;
  readonly reserved: Exact;
}
export const placeKey = (p: Place): string => `${p.warehouseId} ${p.productId} ${p.lotId ?? ''}`;

/** Adds signed amounts. Rows are touched in one fixed order. */
export async function changeLevels(
  tx: TenantTx,
  at: Company,
  changes: readonly LevelChange[],
  now: Date,
): Promise<void> {
  const merged = new Map<string, LevelChange>();
  for (const change of changes) {
    const key = placeKey(change);
    const sum = merged.get(key);
    merged.set(key, {
      ...change,
      onHand: change.onHand.plus(sum?.onHand ?? ZERO),
      reserved: change.reserved.plus(sum?.reserved ?? ZERO),
    });
  }
  const rows = [...merged].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
  if (rows.length === 0) return;
  const places = Prisma.sql`unnest(${rows.map((r) => r.warehouseId)}::uuid[], ${rows.map((r) => r.productId)}::uuid[],
    ${rows.map((r) => r.lotId)}::uuid[], ${rows.map((r) => text4(r.onHand))}::numeric[],
    ${rows.map((r) => text4(r.reserved))}::numeric[]) AS n (warehouse_id, product_id, lot_id, on_hand, reserved)`;
  await tx.$executeRaw`
    INSERT INTO stock_levels (tenant_id, dossier_id, id, warehouse_id, product_id, lot_id)
    SELECT ${at.tenantId}::uuid, ${at.dossierId}::uuid, uuidv7(), n.warehouse_id, n.product_id, n.lot_id
      FROM ${places} ORDER BY 4, 5, 6
    ON CONFLICT DO NOTHING`;
  await tx.$executeRaw`
    UPDATE stock_levels l
       SET quantity_on_hand = l.quantity_on_hand + n.on_hand,
           quantity_reserved = l.quantity_reserved + n.reserved, updated_at = ${now}
      FROM ${places}
     WHERE l.tenant_id = ${at.tenantId}::uuid AND l.dossier_id = ${at.dossierId}::uuid
       AND l.warehouse_id = n.warehouse_id AND l.product_id = n.product_id
       AND l.lot_id IS NOT DISTINCT FROM n.lot_id`;
}

export interface Shortage {
  readonly warehouseId: string;
  readonly warehouseCode: string;
  readonly productId: string;
  readonly sku: string;
  /** Free quantity after the movement: negative by what is missing. */
  readonly free: Exact;
}
/** Places that now promise more than they hold, or hold less than nothing of one lot. */
export async function findShortages(
  tx: TenantTx,
  at: Company,
  places: readonly Pick<Place, 'warehouseId' | 'productId'>[],
  limit: 'FREE' | 'ON_HAND' = 'FREE',
): Promise<Shortage[]> {
  if (places.length === 0) return [];
  const rows = await tx.$queryRaw<
    {
      warehouse_id: string;
      warehouse_code: string;
      product_id: string;
      sku: string;
      free: Prisma.Decimal;
    }[]
  >`
    WITH touched AS (
      SELECT DISTINCT warehouse_id, product_id
        FROM unnest(${places.map((p) => p.warehouseId)}::uuid[], ${places.map((p) => p.productId)}::uuid[])
             AS t (warehouse_id, product_id)),
    free AS (
      SELECT l.warehouse_id, l.product_id,
             sum(l.quantity_on_hand - CASE WHEN ${limit === 'FREE'} THEN l.quantity_reserved ELSE 0 END) AS total,
             min(l.quantity_on_hand) FILTER (WHERE l.lot_id IS NOT NULL) AS worst_lot
        FROM stock_levels l JOIN touched USING (warehouse_id, product_id)
       WHERE l.tenant_id = ${at.tenantId}::uuid AND l.dossier_id = ${at.dossierId}::uuid
       GROUP BY l.warehouse_id, l.product_id)
    SELECT f.warehouse_id, w.code AS warehouse_code, f.product_id, p.sku,
           least(f.total, coalesce(f.worst_lot, f.total)) AS free
      FROM free f
      JOIN warehouses w ON w.tenant_id = ${at.tenantId}::uuid AND w.id = f.warehouse_id
      JOIN products p ON p.tenant_id = ${at.tenantId}::uuid AND p.id = f.product_id
     WHERE f.total < 0 OR f.worst_lot < 0
     ORDER BY p.sku, w.code`;
  return rows.map((r) => ({
    warehouseId: r.warehouse_id,
    warehouseCode: r.warehouse_code,
    productId: r.product_id,
    sku: r.sku,
    free: D(r.free),
  }));
}

export async function readLevels(
  tx: TenantTx,
  at: Company,
  filter: { readonly productIds: readonly string[]; readonly warehouseIds?: readonly string[] },
): Promise<LevelChange[]> {
  const rows = await tx.stockLevel.findMany({
    where: {
      dossierId: at.dossierId,
      productId: { in: [...filter.productIds] },
      ...(filter.warehouseIds ? { warehouseId: { in: [...filter.warehouseIds] } } : {}),
    },
  });
  return rows.map((r) => ({
    warehouseId: r.warehouseId,
    productId: r.productId,
    lotId: r.lotId,
    onHand: D(r.quantityOnHand),
    reserved: D(r.quantityReserved),
  }));
}

// Operations ---------------------------------------------------------------------------

const operationParts = {
  stockMovements: { orderBy: { lineNo: 'asc' } },
} satisfies Prisma.StockOperationInclude;
export type OperationRow = Prisma.StockOperationGetPayload<{ include: typeof operationParts }>;

export const findOperations = (tx: TenantTx, ids: readonly string[]): Promise<OperationRow[]> =>
  tx.stockOperation.findMany({ where: { id: { in: [...ids] } }, include: operationParts });

/** What is hashed. Used when validating and by the verifier, so both read the same columns. */
export const recordOf = (row: OperationRow): StockOperationRecord => ({
  id: row.id,
  tenantId: row.tenantId,
  dossierId: row.dossierId,
  type: row.type,
  number: row.number,
  operationDate: dateText(row.operationDate),
  salesDocumentId: row.salesDocumentId,
  purchaseDocumentId: row.purchaseDocumentId,
  transferId: row.transferId,
  inventoryCountId: row.inventoryCountId,
  reversesId: row.reversesId,
  reason: row.reason,
  userId: row.validatedById,
  movements: row.stockMovements.map((m) => ({
    lineNo: m.lineNo,
    warehouseId: m.warehouseId,
    productId: m.productId,
    lotId: m.lotId,
    quantity: m.quantity.toFixed(4),
    packagingId: m.packagingId,
    packagingQuantity: m.packagingQuantity?.toFixed(4) ?? null,
    cost:
      m.unitCost && m.value && m.quantityAfter && m.valueAfter && m.pmpAfter
        ? {
            unitCost: m.unitCost.toFixed(4),
            value: m.value.toFixed(4),
            quantityAfter: m.quantityAfter.toFixed(4),
            valueAfter: m.valueAfter.toFixed(4),
            pmpAfter: m.pmpAfter.toFixed(4),
          }
        : null,
    costOfId: m.costOfId,
    replacesCostId: m.replacesCostId,
    salesLineId: m.salesLineId,
    purchaseLineId: m.purchaseLineId,
  })),
});

/** What the goods of a sales line cost when they left, per base unit. */
export async function issueCosts(
  tx: TenantTx,
  salesLineIds: readonly string[],
): Promise<Map<string, Exact>> {
  const rows = await tx.$queryRaw<{ sales_line_id: string; unit_cost: Prisma.Decimal | null }[]>`
    WITH issued AS (
      SELECT m.sales_line_id, m.quantity,
             -- A van movement gets its cost later, from a row that names it.
             coalesce(m.value, (SELECT sum(a.value) FROM stock_movements a
                                 WHERE a.tenant_id = m.tenant_id AND a.cost_of_id = m.id)) AS value
        FROM stock_movements m
        JOIN stock_operations o ON o.tenant_id = m.tenant_id AND o.id = m.operation_id
       WHERE m.tenant_id = (SELECT zaki_current_tenant()) AND o.type = 'SALE_ISSUE'
         AND m.sales_line_id = ANY(${[...salesLineIds]}::uuid[]))
    SELECT sales_line_id, round(sum(value) / sum(quantity), 4) AS unit_cost
      FROM issued GROUP BY sales_line_id HAVING sum(quantity) <> 0`;
  return new Map(rows.flatMap((r) => (r.unit_cost ? [[r.sales_line_id, D(r.unit_cost)]] : [])));
}

// Lots ---------------------------------------------------------------------------------

/**
 * Lots that left on a sales line and have not come back, last to expire first: a client sends
 * back what they received last. Later documents point to the line directly or through an invoice.
 */
export async function returnableLots(
  tx: TenantTx,
  salesLineIds: readonly string[],
): Promise<Map<string, { lotId: string; quantity: Exact }[]>> {
  const rows = await tx.$queryRaw<{ origin: string; lot_id: string; quantity: Prisma.Decimal }[]>`
    WITH RECURSIVE family AS (
      SELECT id AS origin, id AS line_id FROM unnest(${[...salesLineIds]}::uuid[]) id
      UNION
      SELECT f.origin, k.target_line_id FROM family f
        JOIN sales_line_links k ON k.tenant_id = (SELECT zaki_current_tenant())
             AND k.source_line_id = f.line_id)
    SELECT f.origin, m.lot_id, -sum(m.quantity) AS quantity
      FROM family f
      JOIN stock_movements m ON m.tenant_id = (SELECT zaki_current_tenant())
           AND m.sales_line_id = f.line_id
      JOIN stock_operations o ON o.tenant_id = m.tenant_id AND o.id = m.operation_id
      JOIN product_lots b ON b.tenant_id = m.tenant_id AND b.id = m.lot_id
     WHERE (o.type = 'SALE_ISSUE' AND f.line_id = f.origin) OR o.type = 'SALE_RETURN'
     GROUP BY f.origin, m.lot_id, b.expiry_date
    HAVING sum(m.quantity) < 0
     ORDER BY b.expiry_date DESC NULLS FIRST, m.lot_id DESC`;
  const found = new Map<string, { lotId: string; quantity: Exact }[]>();
  for (const row of rows) {
    const lots = found.get(row.origin) ?? [];
    lots.push({ lotId: row.lot_id, quantity: D(row.quantity) });
    found.set(row.origin, lots);
  }
  return found;
}

// Reservations -------------------------------------------------------------------------

export const activeReservations = (tx: TenantTx, salesLineIds: readonly string[]) =>
  tx.stockReservation.findMany({
    where: { salesLineId: { in: [...salesLineIds] }, status: 'ACTIVE' },
    orderBy: { id: 'asc' },
  });
