import type { ApiModule } from '../../platform/kernel/index.js';
import type { ScfDeps } from './ports.js';
import { routes } from './routes.js';
import { eventHandlers } from './use-cases/facts.js';

export type { PartnerNames, ScfDeps, SubLedgers, UninvoicedSale } from './ports.js';
export { accountingPreflight } from './preflight.js';
export { periodLockSerializer } from './use-cases/periods.js';

export const createScfAccounting = (deps: ScfDeps): ApiModule => ({
  name: 'scf-accounting',
  routes: routes(deps),
  events: eventHandlers(deps),
});
