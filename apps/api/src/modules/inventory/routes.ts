import { api } from '@zaki/contracts';
import { route, routeOnce, type Route } from '../../platform/kernel/index.js';
import type { InventoryDeps } from './ports.js';
import * as counts from './use-cases/counts.js';
import * as levels from './use-cases/levels.js';
import * as lots from './use-cases/lots/lots.js';
import * as operations from './use-cases/operations.js';
import * as transfers from './use-cases/transfers.js';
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

  route(api.stock.levels, ({ query }, ctx) => levels.listLevels(deps, query, ctx)),
  route(api.stock.movements, ({ query }, ctx) => levels.listMovements(deps, query, ctx)),
  route(api.stock.setThresholds, ({ params, body }, ctx) =>
    levels.setThresholds(deps, params.id, body.items, ctx),
  ),

  route(api.stockOperations.get, ({ params }, ctx) =>
    operations.getOperation(deps, params.id, ctx),
  ),
  routeOnce(api.stockOperations.create, ({ body }, ctx, tx) =>
    operations.createOperation(deps, body, ctx, tx),
  ),
  routeOnce(api.stockOperations.reverse, ({ params, body }, ctx, tx) =>
    operations.reverseOperation(deps, params.id, body.reason, ctx, tx),
  ),

  route(api.lots.list, ({ query }, ctx) => lots.listLots(deps, query, ctx)),
  route(api.lots.expiring, ({ query }, ctx) => lots.expiring(deps, query.warehouseId, ctx)),
  route(api.lots.get, ({ params }, ctx) => lots.getLot(deps, params.id, ctx)),
  route(api.lots.trace, ({ params }, ctx) => lots.traceLot(deps, params.id, ctx)),
  route(api.lots.update, ({ params, body }, ctx) => lots.updateLot(deps, params.id, body, ctx)),
  route(api.lots.setStatus, ({ params, body }, ctx) =>
    lots.setLotStatus(deps, params.id, body, ctx),
  ),

  route(api.inventoryCounts.list, ({ query }, ctx) => counts.listCounts(deps, query, ctx)),
  route(api.inventoryCounts.get, ({ params }, ctx) => counts.getCount(deps, params.id, ctx)),
  route(api.inventoryCounts.lines, ({ params, query }, ctx) =>
    counts.listLines(deps, params.id, query, ctx),
  ),
  routeOnce(api.inventoryCounts.create, ({ body }, ctx, tx) => counts.createCount(body, ctx, tx)),
  route(api.inventoryCounts.saveLines, ({ params, body }, ctx) =>
    counts.saveLines(deps, params.id, body.lines, ctx),
  ),
  routeOnce(api.inventoryCounts.validate, ({ params, body }, ctx, tx) =>
    counts.validateCount(deps, params.id, body.version, ctx, tx),
  ),
  route(api.inventoryCounts.discard, ({ params, body }, ctx) =>
    counts.discardCount(deps, params.id, body.version, ctx),
  ),

  route(api.stockTransfers.list, ({ query }, ctx) => transfers.listTransfers(deps, query, ctx)),
  route(api.stockTransfers.get, ({ params }, ctx) => transfers.getTransfer(deps, params.id, ctx)),
  routeOnce(api.stockTransfers.create, ({ body }, ctx, tx) =>
    transfers.createTransfer(body, ctx, tx),
  ),
  route(api.stockTransfers.update, ({ params, body }, ctx) =>
    transfers.updateTransfer(deps, params.id, body, ctx),
  ),
  route(api.stockTransfers.discard, ({ params, body }, ctx) =>
    transfers.discardTransfer(deps, params.id, body.version, ctx),
  ),
  routeOnce(api.stockTransfers.ship, ({ params, body }, ctx, tx) =>
    transfers.ship(deps, params.id, body.version, ctx, tx),
  ),
  routeOnce(api.stockTransfers.receive, ({ params, body }, ctx, tx) =>
    transfers.receive(deps, params.id, body, ctx, tx),
  ),
];
