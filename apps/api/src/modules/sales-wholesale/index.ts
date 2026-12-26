import type { ApiModule } from '../../platform/kernel/index.js';
import type { Sales } from './contract.js';
import type { SalesDeps } from './ports.js';
import { salesRoutes } from './routes.js';
import { flagBouncedCheck, totalsBetween } from './use-cases/shared-calls.js';

export type * from './contract.js';
export type * from './ports.js';
export { commissionFigures, type CommissionFigures } from './repository/commission-figures.js';
export { salesPrintSources } from './use-cases/print-sources.js';
export { clientDirectory, uninvoicedDeliveries } from './use-cases/tax-statements.js';
export { uninvoicedSalesBetween } from './use-cases/uninvoiced.js';
export { salesDocumentSerializer } from './use-cases/record.js';
export { createVanSales } from './use-cases/import-van.js';
export { createSalesSettlement } from './use-cases/settlement.js';
export { createOrderDesk, waitingPortalOrders } from './use-cases/order-desk.js';
export { clientTerms } from './use-cases/shared-calls.js';

/** Treasury needs this before it exists itself, so it does not depend on `SalesDeps`. */
export const sales: Sales = { flagBouncedCheck, totalsBetween };

export const createSales = (deps: SalesDeps): ApiModule => ({
  name: 'sales-wholesale',
  routes: salesRoutes(deps),
});
