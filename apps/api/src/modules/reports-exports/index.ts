import { api } from '@zaki/contracts';
import { route, routeOnce, type ApiModule } from '../../platform/kernel/index.js';
import * as packs from './packs.js';
import type { Deps } from './ports.js';

export type { Deps } from './ports.js';
export {
  createOwnerBoard,
  ownerAlertsPreflight,
  type Messaging,
  type OwnerDeps,
} from './owner/index.js';
export { createSalesReports } from './sales-reports/index.js';

/** The DGI export pack. */
export function createReportsExports(deps: Deps): ApiModule {
  return {
    name: 'reports-exports',
    routes: [
      route(api.auditPacks.list, ({ query }, ctx) => packs.listPacks(deps, ctx, query)),
      route(api.auditPacks.get, ({ params }, ctx) => packs.readPack(deps, ctx, params.id)),
      route(api.auditPacks.file, ({ params }, ctx) => packs.readPackFile(deps, ctx, params.id)),
      routeOnce(api.auditPacks.request, ({ body }, ctx, tx) => packs.requestPack(ctx, tx, body)),
    ],
    jobs: [
      {
        name: 'reports-exports.audit-packs',
        everySeconds: 5,
        run: (now) => packs.buildWaitingPacks(deps, now),
      },
    ],
  };
}
