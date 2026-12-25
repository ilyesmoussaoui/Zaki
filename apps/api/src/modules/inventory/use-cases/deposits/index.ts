import { api } from '@zaki/contracts';
import { route, routeOnce, type ApiModule } from '../../../../platform/kernel/index.js';
import type { PackagingDeposits } from '../../contract.js';
import type { DepositDeps } from '../../ports.js';
import * as balances from './balances.js';
import { packagingDeposits } from './documents.js';
import { record, reverse } from './record.js';
import * as returnables from './returnables.js';

/** Apart from the stock because it credits accounts, and the partner ledger needs no stock. */
export const createPackagingDeposits = (
  deps: DepositDeps,
): { readonly module: ApiModule; readonly deposits: PackagingDeposits } => ({
  deposits: packagingDeposits,
  module: {
    name: 'packaging-deposits',
    routes: [
      route(api.returnables.list, ({ query }, ctx) =>
        returnables.listReturnables(deps, query.archived === 'true', ctx),
      ),
      routeOnce(api.returnables.create, ({ body }, ctx, tx) =>
        returnables.createReturnable(body, ctx, tx),
      ),
      route(api.returnables.update, ({ params, body }, ctx) =>
        returnables.updateReturnable(deps, params.id, body, ctx),
      ),
      route(api.returnables.ofProduct, ({ params }, ctx) =>
        returnables.readProductReturnables(deps, params.id, ctx),
      ),
      route(api.returnables.setOfProduct, ({ params, body }, ctx) =>
        returnables.setProductReturnables(deps, params.id, body.items, ctx),
      ),
      route(api.packagingDeposits.balances, ({ query }, ctx) =>
        balances.listBalances(deps, query, ctx),
      ),
      route(api.packagingDeposits.ofPartner, ({ params }, ctx) =>
        balances.ofPartner(deps, params.id, ctx),
      ),
      route(api.packagingDeposits.movements, ({ query }, ctx) =>
        balances.listMovements(deps, query, ctx),
      ),
      routeOnce(api.packagingDeposits.record, ({ body }, ctx, tx) => record(deps, body, ctx, tx)),
      routeOnce(api.packagingDeposits.reverse, ({ params, body }, ctx, tx) =>
        reverse(deps, params.id, body.reason, ctx, tx),
      ),
    ],
  },
});
