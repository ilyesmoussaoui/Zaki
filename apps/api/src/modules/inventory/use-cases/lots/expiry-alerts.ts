import { isOpen } from '@zaki/contracts';
import { Prisma, type TenantTx } from '../../../../platform/database/index.js';
import { fiscalDateOf, type SnapshotProvider } from '../../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../../platform/outbox/index.js';
import { dateText } from '../../../catalog-colisage/index.js';
import type { InventoryDeps } from '../../ports.js';
import { alertOf } from './lots.js';
import { lotStockSql } from './stock.js';

const DAYS = { D90: 90, D60: 60, D30: 30, EXPIRED: 0 } as const;

/**
 * Announces each lot once when it comes within 90, 60 and 30 days of its end, and once when it has
 * passed it. The lot remembers the last alert, so a worker that was off for a week misses nothing
 * and one that runs twice says nothing twice.
 */
export async function announceExpiringLots(
  deps: InventoryDeps,
  watch: {
    readonly tenants: () => Promise<readonly string[]>;
    readonly snapshots: SnapshotProvider;
  },
  now: Date,
): Promise<void> {
  for (const tenantId of await watch.tenants()) {
    const rights = await watch.snapshots.current(tenantId, now);
    if (rights.lifecycle !== 'ACTIVE' || !isOpen({ module: 'batch_fefo' }, rights)) continue;
    await deps.db.withTenant({ tenantId }, async (tx) => {
      const companies = await tx.dossier.findMany({
        where: { archivedAt: null },
        select: { id: true },
      });
      for (const { id } of companies) await announce(tx, { tenantId, dossierId: id }, now);
    });
  }
}

async function announce(
  tx: TenantTx,
  at: { readonly tenantId: string; readonly dossierId: string },
  now: Date,
): Promise<void> {
  const today = fiscalDateOf(now);
  const rows = await tx.$queryRaw<
    {
      id: string;
      lot_number: string;
      product_id: string;
      sku: string;
      name_fr: string;
      expiry_date: Date;
      days_left: number;
      alerted_days: number | null;
      quantity: Prisma.Decimal;
    }[]
  >`
    WITH stock AS (
      SELECT lot_id, sum(quantity) AS quantity FROM (${lotStockSql(at)}) s
       WHERE lot_id IS NOT NULL GROUP BY lot_id HAVING sum(quantity) > 0)
    SELECT b.id, b.lot_number, b.product_id, p.sku, p.name_fr, b.expiry_date,
           b.expiry_date - ${today}::date AS days_left, b.alerted_days, s.quantity
      FROM product_lots b
      JOIN stock s ON s.lot_id = b.id
      JOIN products p ON p.tenant_id = b.tenant_id AND p.id = b.product_id
     WHERE b.tenant_id = ${at.tenantId}::uuid AND b.expiry_date - ${today}::date <= 90
       AND b.alerted_days IS DISTINCT FROM 0
     ORDER BY b.expiry_date, b.id`;
  for (const row of rows) {
    const alert = alertOf(row.days_left);
    if (alert === null) continue;
    const days = DAYS[alert];
    // Another worker may have said it in the meantime: only one of them changes the row.
    const { count } = await tx.productLot.updateMany({
      where: { id: row.id, OR: [{ alertedDays: null }, { alertedDays: { gt: days } }] },
      data: { alertedDays: days },
    });
    if (count === 0) continue;
    await publishDomainEvent(tx, {
      ...at,
      type: 'inventory.lot.expiring.v1',
      aggregateType: 'product_lot',
      aggregateId: row.id,
      payload: {
        date: today,
        number: null,
        label: row.name_fr,
        lotId: row.id,
        lotNumber: row.lot_number,
        productId: row.product_id,
        sku: row.sku,
        alert,
        expiryDate: dateText(row.expiry_date),
        quantity: row.quantity.toFixed(4),
      },
    });
  }
}
