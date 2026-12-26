import type { StockReader } from '../../catalog-colisage/index.js';
import { D, dateColumn, text4, ZERO, type Exact } from '../../catalog-colisage/index.js';
import * as repo from '../repository.js';
import type { TenantTx } from '../../../platform/database/index.js';
import { accessOf } from './access.js';

/** What the catalogue shows beside a product. */
export const stockReader: StockReader = {
  async costs(tx, { tenantId, dossierId }, productIds) {
    if (!dossierId) return new Map();
    return repo.readCosts(tx, { tenantId, dossierId }, productIds);
  },
  async read(tx, ctx, productIds) {
    const { tenantId, dossierId } = ctx;
    if (!dossierId || productIds.length === 0) return new Map();
    const costs = await repo.readCosts(tx, { tenantId, dossierId }, productIds);
    const access = await accessOf(tx, { dossierId, userId: ctx.identity.userId });
    const levels = new Map<
      string,
      Map<string, { warehouseId: string; onHand: Exact; reserved: Exact }>
    >();
    for (const row of await repo.readLevels(tx, { tenantId, dossierId }, { productIds })) {
      if (access && !access.has(row.warehouseId)) continue;
      const places = levels.get(row.productId) ?? new Map();
      // Lots of one product are added up here.
      const sum = places.get(row.warehouseId) ?? { onHand: ZERO, reserved: ZERO };
      places.set(row.warehouseId, {
        warehouseId: row.warehouseId,
        onHand: D(sum.onHand).plus(row.onHand),
        reserved: D(sum.reserved).plus(row.reserved),
      });
      levels.set(row.productId, places);
    }
    return new Map(
      productIds.map((id) => [
        id,
        { levels: [...(levels.get(id)?.values() ?? [])], pmp: costs.get(id) ?? null },
      ]),
    );
  },
};

/**
 * Value of a company's stock at the end of a day: today's, without what moved after that day.
 * Reading back from today stays quick however many years of movements there are.
 */
export async function stockValueOn(
  tx: TenantTx,
  { dossierId }: repo.Company,
  asOf: string,
): Promise<string> {
  const now = await tx.productCost.aggregate({ where: { dossierId }, _sum: { stockValue: true } });
  const since = await tx.stockMovement.aggregate({
    where: { dossierId, operation: { operationDate: { gt: dateColumn(asOf) } } },
    _sum: { value: true },
  });
  return text4(D(now._sum.stockValue ?? '0').minus(D(since._sum.value ?? '0')));
}
