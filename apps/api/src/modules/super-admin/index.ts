import { fiscalDateOf, type ApiModule } from '../../platform/kernel/index.js';
import type { Deps } from './ports.js';
import { superAdminRoutes } from './routes.js';
import { sweepBilling } from './use-cases/sweep-billing.js';

export type { Deps, ProvisionCompany } from './ports.js';
export { impersonationPort } from './use-cases/impersonation.js';
export { RULESETS_CHANNEL } from './use-cases/rulesets.js';

/** The control plane of a cloud installation. Never created on a customer's own server. */
export function createSuperAdmin(deps: Deps): ApiModule {
  return {
    name: 'super-admin',
    routes: superAdminRoutes(deps),
    jobs: [
      {
        name: 'super-admin.past-due',
        // The date in Algiers decides, so all runs of a day but the first find nothing to do.
        everySeconds: 3600,
        run: async (now) => {
          await sweepBilling(deps, { now, fiscalDate: fiscalDateOf(now) });
        },
      },
    ],
  };
}
