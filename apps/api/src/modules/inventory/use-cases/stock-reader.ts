import type { StockReader } from '../../catalog-colisage/index.js';
import { D, ZERO, type Exact } from '../../catalog-colisage/index.js';
import * as repo from '../repository.js';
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
    const access = await accessOf(tx, ctx.identity.userId);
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
