import { Prisma, type $Enums, type TenantTx } from '../../../../platform/database/index.js';
import { D, dateOrNull, type Exact } from '../../../catalog-colisage/index.js';
import type { Company } from '../../repository.js';

/**
 * What each lot really holds. While lots are switched off, goods leave without naming one, so
 * their row falls below zero and the lots keep a figure that is too high. Those goods are taken
 * here from the lots that expired first, as they would have been. A count by lot makes the ledger
 * say the same.
 */
export const lotStockSql = (at: Company, conditions: readonly Prisma.Sql[] = []): Prisma.Sql =>
  Prisma.sql`
    SELECT warehouse_id, product_id, lot_id, lot_number, expiry_date, status, reserved,
           CASE WHEN lot_id IS NULL OR held <= 0 THEN greatest(held, 0)
                ELSE greatest(0, least(held, running - missing)) END AS quantity
      FROM (
        SELECT l.warehouse_id, l.product_id, l.lot_id, b.lot_number, b.expiry_date, b.status,
               l.quantity_reserved AS reserved, l.quantity_on_hand AS held,
               coalesce(-sum(l.quantity_on_hand) FILTER (WHERE l.quantity_on_hand < 0) OVER place, 0) AS missing,
               sum(l.quantity_on_hand) FILTER (WHERE l.quantity_on_hand > 0 AND l.lot_id IS NOT NULL)
                 OVER (PARTITION BY l.warehouse_id, l.product_id ORDER BY b.expiry_date NULLS LAST, l.lot_id) AS running
          FROM stock_levels l
          JOIN warehouses w ON w.tenant_id = l.tenant_id AND w.id = l.warehouse_id
          LEFT JOIN product_lots b ON b.tenant_id = l.tenant_id AND b.id = l.lot_id
         WHERE ${Prisma.join(
           [
             Prisma.sql`l.tenant_id = ${at.tenantId}::uuid`,
             Prisma.sql`l.dossier_id = ${at.dossierId}::uuid`,
             ...conditions,
           ],
           ' AND ',
         )}
        WINDOW place AS (PARTITION BY l.warehouse_id, l.product_id)) held_lots`;

export interface LotStock {
  readonly warehouseId: string;
  readonly productId: string;
  /** Null: goods without a lot. */
  readonly lotId: string | null;
  readonly expiryDate: string | null;
  readonly status: $Enums.LotStatus | null;
  readonly quantity: Exact;
  readonly reserved: Exact;
}
/** First expired first, goods without a date or a lot last. */
export async function readLotStock(
  tx: TenantTx,
  at: Company,
  filter: { readonly warehouseIds: readonly string[]; readonly productIds: readonly string[] },
): Promise<LotStock[]> {
  const rows = await tx.$queryRaw<
    {
      warehouse_id: string;
      product_id: string;
      lot_id: string | null;
      expiry_date: Date | null;
      status: $Enums.LotStatus | null;
      quantity: Prisma.Decimal;
      reserved: Prisma.Decimal;
    }[]
  >`
    SELECT * FROM (${lotStockSql(at, [
      Prisma.sql`l.warehouse_id = ANY(${[...filter.warehouseIds]}::uuid[])`,
      Prisma.sql`l.product_id = ANY(${[...filter.productIds]}::uuid[])`,
    ])}) s
     ORDER BY lot_id IS NULL, expiry_date NULLS LAST, lot_id`;
  return rows.map((row) => ({
    warehouseId: row.warehouse_id,
    productId: row.product_id,
    lotId: row.lot_id,
    expiryDate: dateOrNull(row.expiry_date),
    status: row.status,
    quantity: D(row.quantity),
    reserved: D(row.reserved),
  }));
}
