import type { PreflightCheck } from '../entitlements/index.js';
import { UNFINISHED } from './repository/tours.js';

/** A van on the road holds goods, cash and documents that only the module can bring back. */
export const cashVanPreflight: PreflightCheck = {
  module: 'cash_van_dsd',
  async run(tx, tenantId) {
    const count = await tx.vanTour.count({
      where: { tenantId, status: { in: [...UNFINISHED] } },
    });
    const code = 'preflight.cash_van_dsd.open_tour';
    return { blockers: count > 0 ? [{ code, count }] : [], warnings: [] };
  },
};
