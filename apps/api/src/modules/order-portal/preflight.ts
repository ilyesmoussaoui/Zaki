import type { PreflightCheck } from '../entitlements/index.js';
import { waitingPortalOrders } from '../sales-wholesale/index.js';

/** The orders stay in the sales list, but nobody will be told of them any more. */
export const portalPreflight: PreflightCheck = {
  module: 'b2b_order_portal',
  async run(tx, tenantId) {
    const count = await waitingPortalOrders(tx, tenantId);
    return {
      blockers: [],
      warnings: count === 0 ? [] : [{ code: 'preflight.b2b_order_portal.waiting_order', count }],
    };
  },
};
