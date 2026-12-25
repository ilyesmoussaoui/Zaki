import type { ApiModule } from '../../platform/kernel/index.js';
import { salesRoutes, type SalesDeps } from './routes.js';

export type * from './contract.js';
export type * from './ports.js';
export { commissionFigures, type CommissionFigures } from './repository/commission-figures.js';
export { clientDirectory } from './client-directory.js';
export { clientTerms } from './client-terms.js';

export const createSales = (deps: SalesDeps): { readonly module: ApiModule } => ({
  module: { name: 'sales-wholesale', routes: salesRoutes(deps) },
});
