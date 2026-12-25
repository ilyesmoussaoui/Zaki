import type { PreflightCheck } from '../../entitlements/index.js';

const found = (code: string, count: number) => (count > 0 ? [{ code, count }] : []);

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
    return {
      // Nobody could receive these goods any more.
      blockers: found('preflight.multi_warehouse.transfers_open', onTheRoad),
      warnings: found('preflight.multi_warehouse.stock_elsewhere', others.length),
    };
  },
};

/** Quantities stay. Goods leave without a lot until the module is back. */
export const lotsPreflight: PreflightCheck = {
  module: 'batch_fefo',
  async run(tx, tenantId) {
    const held = await tx.stockLevel.groupBy({
      by: ['lotId'],
      where: { tenantId, lotId: { not: null }, quantityOnHand: { gt: 0 } },
    });
    const stopped = await tx.productLot.count({
      where: {
        tenantId,
        status: { not: 'AVAILABLE' },
        stockLevels: { some: { quantityOnHand: { gt: 0 } } },
      },
    });
    return {
      // Without lots nothing would stop these from being sold.
      blockers: found('preflight.batch_fefo.blocked_lots_in_stock', stopped),
      warnings: found('preflight.batch_fefo.lots_hidden', held.length),
    };
  },
};

export const depositsPreflight: PreflightCheck = {
  module: 'packaging_deposits',
  async run(tx, tenantId) {
    const open = await tx.packagingDepositBalance.groupBy({
      by: ['partnerId'],
      where: { tenantId, quantity: { not: 0 } },
    });
    return {
      blockers: [],
      warnings: found('preflight.packaging_deposits.balances_open', open.length),
    };
  },
};
