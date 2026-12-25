import { api } from '@zaki/contracts';
import { route, routeOnce, type Route } from '../../platform/kernel/index.js';
import type { InventoryDeps } from './ports.js';
import * as warehouses from './use-cases/warehouses.js';

export const routes = (deps: InventoryDeps): Route[] => [
  route(api.warehouses.list, (_, ctx) => warehouses.listWarehouses(deps, ctx)),
  routeOnce(api.warehouses.create, ({ body }, ctx, tx) =>
    warehouses.createWarehouse(body, ctx, tx),
  ),
  route(api.warehouses.update, ({ params, body }, ctx) =>
    warehouses.updateWarehouse(deps, params.id, body, ctx),
  ),
  route(api.warehouses.archive, ({ params, body }, ctx) =>
    warehouses.archiveWarehouse(deps, params.id, body.version, ctx),
  ),
  route(api.warehouses.userAccess, ({ params }, ctx) =>
    warehouses.readUserAccess(deps, params.id, ctx),
  ),
  route(api.warehouses.setUserAccess, ({ params, body }, ctx) =>
    warehouses.setUserAccess(deps, params.id, body.items, ctx),
  ),
];
