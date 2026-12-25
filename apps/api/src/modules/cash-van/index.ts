import type { ApiModule } from '../../platform/kernel/index.js';
import type { CashVanDeps } from './ports.js';
import { cashVanRoutes } from './routes.js';

export type { CashVanDeps } from './ports.js';
export { cashVanPreflight } from './preflight.js';

export const createCashVan = (deps: CashVanDeps): ApiModule => ({
  name: 'cash-van',
  routes: cashVanRoutes(deps),
});
