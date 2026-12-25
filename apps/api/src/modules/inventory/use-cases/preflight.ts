import type { PreflightCheck } from '../../entitlements/index.js';

/** Before several warehouses are switched off for a customer. */
export const multiWarehousePreflight: PreflightCheck = {
  module: 'multi_warehouse',
  async run(tx, tenantId) {
    const onTheRoad = await tx.stockTransfer.count({
      where: {
        tenantId,
        kind: 'INTER_WAREHOUSE',
        status: { in: ['IN_TRANSIT', 'PARTIALLY_RECEIVED'] },
      },
    });
    const others = await tx.stockLevel.groupBy({
      by: ['warehouseId'],
      where: {
        tenantId,
        quantityOnHand: { not: 0 },
        warehouse: { isDefault: false, kind: { in: ['DEPOT', 'STORE', 'QUARANTINE'] } },
      },
    });
    const found = (code: string, count: number) => (count > 0 ? [{ code, count }] : []);
    return {
      // Nobody could receive these goods any more.
      blockers: found('preflight.multi_warehouse.transfers_open', onTheRoad),
      warnings: found('preflight.multi_warehouse.stock_elsewhere', others.length),
    };
  },
};
