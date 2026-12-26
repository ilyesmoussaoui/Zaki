import { api, vanSync } from '@zaki/contracts';
import type { TenantTx } from '../../platform/database/index.js';
import { route, routeOnce, type Route, type TenantContext } from '../../platform/kernel/index.js';
import type { CashVanDeps } from './ports.js';
import { listAnomalies, resolveAnomaly } from './use-cases/anomalies.js';
import { enrolDevice, inviteDevice, retryDevice, withdrawDevice } from './use-cases/devices.js';
import { prepareTour } from './use-cases/prepare.js';
import { readReadiness } from './use-cases/readiness.js';
import { receiveEnvelopes } from './use-cases/receive-envelopes.js';
import { reconcileTour } from './use-cases/reconcile.js';
import { createRoute, listRoutes, readRoute, updateRoute } from './use-cases/routes.js';
import {
  cancelTour,
  createTour,
  listTours,
  loadTour,
  readTour,
  updateTour,
} from './use-cases/tours.js';
import {
  archiveVehicle,
  createVehicle,
  listDrivers,
  listVehicles,
  updateVehicle,
} from './use-cases/vehicles.js';

export function cashVanRoutes(deps: CashVanDeps): Route[] {
  const work = <T>(ctx: TenantContext, run: (tx: TenantTx) => Promise<T>): Promise<T> =>
    deps.db.withTenant(ctx, run);
  return [
    route(vanSync.enrol, ({ body }, ctx) => enrolDevice(deps, ctx, body)),
    route(vanSync.tour, async ({ body }, ctx) => ({
      sections: await prepareTour(deps, ctx, body.known),
      serverTime: ctx.now.toISOString(),
    })),
    route(vanSync.envelopes, ({ body }, ctx) => receiveEnvelopes(deps, ctx, body.envelopes)),

    route(api.vehicles.list, (_, ctx) => work(ctx, (tx) => listVehicles(tx, ctx))),
    routeOnce(api.vehicles.create, ({ body }, ctx, tx) => createVehicle(deps, tx, ctx, body)),
    route(api.vehicles.update, ({ params, body }, ctx) =>
      work(ctx, (tx) => updateVehicle(tx, ctx, params.id, body)),
    ),
    route(api.vehicles.archive, ({ params, body }, ctx) =>
      work(ctx, (tx) => archiveVehicle(deps, tx, ctx, params.id, body.version)),
    ),
    route(api.vehicles.invite, ({ params }, ctx) =>
      work(ctx, (tx) => inviteDevice(deps, tx, ctx, params.id)),
    ),
    route(api.vehicles.withdrawDevice, ({ params, body }, ctx) =>
      work(ctx, (tx) => withdrawDevice(deps, tx, ctx, params.id, body)),
    ),
    route(api.vehicles.retryDevice, ({ params, body }, ctx) =>
      work(ctx, (tx) => retryDevice(tx, ctx, params.id, body.reason)),
    ),
    route(api.vanDrivers.list, (_, ctx) => work(ctx, (tx) => listDrivers(tx, ctx))),

    route(api.deliveryRoutes.list, (_, ctx) => work(ctx, (tx) => listRoutes(tx, ctx))),
    route(api.deliveryRoutes.get, ({ params }, ctx) =>
      work(ctx, (tx) => readRoute(tx, ctx, params.id)),
    ),
    routeOnce(api.deliveryRoutes.create, ({ body }, ctx, tx) => createRoute(tx, ctx, body)),
    route(api.deliveryRoutes.update, ({ params, body }, ctx) =>
      work(ctx, (tx) => updateRoute(tx, ctx, params.id, body)),
    ),

    route(api.vanTours.list, ({ query }, ctx) => work(ctx, (tx) => listTours(tx, ctx, query))),
    route(api.vanTours.readiness, ({ query }, ctx) =>
      work(ctx, (tx) => readReadiness(tx, ctx, query.routeId)),
    ),
    route(api.vanTours.get, ({ params }, ctx) => work(ctx, (tx) => readTour(tx, ctx, params.id))),
    routeOnce(api.vanTours.create, ({ body }, ctx, tx) => createTour(deps, tx, ctx, body)),
    route(api.vanTours.update, ({ params, body }, ctx) =>
      work(ctx, (tx) => updateTour(tx, ctx, params.id, body)),
    ),
    routeOnce(api.vanTours.load, ({ params, body }, ctx, tx) =>
      loadTour(deps, tx, ctx, params.id, body),
    ),
    routeOnce(api.vanTours.cancel, ({ params, body }, ctx, tx) =>
      cancelTour(deps, tx, ctx, params.id, body),
    ),
    routeOnce(api.vanTours.reconcile, ({ params, body }, ctx, tx) =>
      reconcileTour(deps, tx, ctx, params.id, body),
    ),

    route(api.vanAnomalies.list, ({ query }, ctx) =>
      work(ctx, (tx) => listAnomalies(tx, ctx, query)),
    ),
    route(api.vanAnomalies.resolve, ({ params, body }, ctx) =>
      work(ctx, (tx) => resolveAnomaly(tx, ctx, params.id, body)),
    ),
  ];
}
