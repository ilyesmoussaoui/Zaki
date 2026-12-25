import { api } from '@zaki/contracts';
import { z } from 'zod';
import type { Database, TenantTx } from '../../platform/database/index.js';
import {
  decodeCursor,
  route,
  routeOnce,
  type Route,
  type TenantContext,
} from '../../platform/kernel/index.js';
import { actorOf } from './actor.js';
import { listClients, readClient } from './repository/clients.js';
import * as clients from './use-cases/clients.js';
import * as receivables from './use-cases/receivables.js';

const clientCursor = z.tuple([z.string(), z.uuid()]);

export function salesRoutes(deps: { readonly db: Database }): Route[] {
  const within = <T>(ctx: TenantContext, work: (tx: TenantTx) => Promise<T>) =>
    deps.db.withTenant(ctx, work);
  return [
    route(api.clients.list, ({ query: { cursor, ...filter } }, ctx) =>
      within(ctx, (tx) =>
        listClients(tx, actorOf(ctx), {
          ...filter,
          after: cursor === undefined ? undefined : decodeCursor(clientCursor, cursor),
        }),
      ),
    ),
    route(api.clients.get, ({ params }, ctx) =>
      within(ctx, (tx) => readClient(tx, actorOf(ctx), params.id)),
    ),
    routeOnce(api.clients.create, ({ body }, ctx, tx) => clients.createClient(tx, ctx, body)),
    route(api.clients.open, ({ params }, ctx) =>
      within(ctx, (tx) => clients.openClient(tx, ctx, params.id)),
    ),
    route(api.clients.update, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.updateClient(tx, ctx, params.id, body)),
    ),
    route(api.clients.block, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.blockClient(tx, ctx, params.id, body)),
    ),
    route(api.clients.unblock, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.unblockClient(tx, ctx, params.id, body)),
    ),
    route(api.clients.archive, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.archiveClient(tx, ctx, params.id, body)),
    ),
    routeOnce(api.clients.setOpeningBalance, ({ params, body }, ctx, tx) =>
      clients.setOpeningBalance(tx, ctx, params.id, body),
    ),
    route(api.clients.verifications, ({ params }, ctx) =>
      within(ctx, (tx) => clients.listVerifications(tx, ctx, params.id)),
    ),
    routeOnce(api.clients.verify, ({ params, body }, ctx, tx) =>
      clients.verifyClient(tx, ctx, params.id, body),
    ),
    route(api.clients.taxExemptions, ({ params }, ctx) =>
      within(ctx, (tx) => clients.listTaxExemptions(tx, ctx, params.id)),
    ),
    routeOnce(api.clients.addTaxExemption, ({ params, body }, ctx, tx) =>
      clients.addTaxExemption(tx, ctx, params.id, body),
    ),

    route(api.clients.exposure, ({ params }, ctx) =>
      within(ctx, (tx) => receivables.readExposure(tx, ctx, params.id)),
    ),
    route(api.clients.statement, ({ params, query }, ctx) =>
      within(ctx, (tx) => receivables.readClientStatement(tx, ctx, params.id, query)),
    ),
    route(api.clients.aging, ({ params }, ctx) =>
      within(ctx, (tx) => receivables.readClientAging(tx, ctx, params.id)),
    ),
    route(api.clients.openItems, ({ params }, ctx) =>
      within(ctx, (tx) => receivables.listOpenItems(tx, ctx, params.id)),
    ),
    route(api.receivables.aging, ({ query }, ctx) =>
      within(ctx, (tx) => receivables.listAging(tx, ctx, query)),
    ),
  ];
}
