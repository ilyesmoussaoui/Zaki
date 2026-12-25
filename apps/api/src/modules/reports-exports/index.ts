import type { ApiModule } from '../../platform/kernel/index.js';
import type { PreflightCheck } from '../entitlements/index.js';
import type { OwnerDeps } from './ports.js';
import { ownerRoutes } from './routes.js';
import { deliver } from './use-cases/deliver.js';
import { goRound } from './use-cases/digest.js';
import { telegramLinks } from './use-cases/telegram-link.js';
import { eventHandlers } from './use-cases/watch.js';

export type { Messaging, OwnerDeps } from './ports.js';
export { createSalesReports } from './sales-reports/index.js';

/** Nothing is lost when the module goes off, but people stop hearing from it. */
export const ownerAlertsPreflight: PreflightCheck = {
  module: 'owner_alerts',
  async run(tx, tenantId) {
    const count = await tx.alertChannel.count({
      where: { tenantId, isActive: true, verifiedAt: { not: null } },
    });
    return {
      blockers: [],
      warnings: count === 0 ? [] : [{ code: 'preflight.owner_alerts.channels', count }],
    };
  },
};

export function createReports(deps: OwnerDeps): ApiModule {
  return {
    name: 'reports-exports',
    routes: ownerRoutes(deps),
    events: eventHandlers(deps),
    jobs: [
      { name: 'reports-exports.deliver-alerts', everySeconds: 2, run: () => deliver(deps) },
      { name: 'reports-exports.watch-companies', everySeconds: 300, run: () => goRound(deps) },
      ...(deps.messaging.telegram
        ? [{ name: 'reports-exports.link-telegram', everySeconds: 3, run: telegramLinks(deps) }]
        : []),
    ],
  };
}
