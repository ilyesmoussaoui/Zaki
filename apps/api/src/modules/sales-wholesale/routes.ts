import { api } from '@zaki/contracts';
import { z } from 'zod';
import type { Database, TenantTx } from '../../platform/database/index.js';
import {
  decodeCursor,
  inDossier,
  route,
  routeOnce,
  type Route,
  type TenantContext,
} from '../../platform/kernel/index.js';
import { listClients, readClient } from './repository/clients.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { Partners } from '../partners/index.js';
import { clientUseCases } from './use-cases/clients.js';
import { createRep, listReps, readRep, updateRep } from './use-cases/reps.js';
import { receivableUseCases } from './use-cases/receivables.js';

const clientCursor = z.tuple([z.string(), z.uuid()]);

export interface SalesDeps {
  readonly db: Database;
  readonly partners: Partners;
  readonly audit: AuditIsca;
}

export function salesRoutes(deps: SalesDeps): Route[] {
  const clients = clientUseCases(deps);
  const receivables = receivableUseCases(deps);
  const within = <T>(ctx: TenantContext, work: (tx: TenantTx) => Promise<T>) =>
    deps.db.withTenant(ctx, work);
  return [
    route(api.salesReps.list, ({ query }, ctx) => within(ctx, (tx) => listReps(tx, ctx, query))),
    route(api.salesReps.get, ({ params }, ctx) => within(ctx, (tx) => readRep(tx, ctx, params.id))),
    routeOnce(api.salesReps.create, ({ body }, ctx, tx) => createRep(tx, ctx, body)),
    route(api.salesReps.update, ({ params, body }, ctx) =>
      within(ctx, (tx) => updateRep(tx, ctx, params.id, body)),
    ),
    route(api.clients.list, ({ query: { cursor, ...filter } }, ctx) =>
      within(ctx, (tx) =>
        listClients(tx, inDossier(ctx), {
          ...filter,
          after: cursor === undefined ? undefined : decodeCursor(clientCursor, cursor),
        }),
      ),
    ),
    route(api.clients.get, ({ params }, ctx) =>
      within(ctx, (tx) => readClient(tx, inDossier(ctx), params.id)),
    ),
    routeOnce(api.clients.create, ({ body }, ctx, tx) => clients.create(tx, ctx, body)),
    route(api.clients.open, ({ params }, ctx) =>
      within(ctx, (tx) => clients.open(tx, ctx, params.id)),
    ),
    route(api.clients.update, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.update(tx, ctx, params.id, body)),
    ),
    route(api.clients.block, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.block(tx, ctx, params.id, body)),
    ),
    route(api.clients.unblock, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.unblock(tx, ctx, params.id, body)),
    ),
    route(api.clients.archive, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.archive(tx, ctx, params.id, body)),
    ),
    routeOnce(api.clients.setOpeningBalance, async ({ params, body }, ctx, tx) => {
      await clients.setOpeningBalance(tx, ctx, params.id, body);
      return receivables.exposure(tx, ctx, params.id);
    }),
    route(api.clients.verifications, ({ params }, ctx) =>
      within(ctx, (tx) => clients.verifications(tx, ctx, params.id)),
    ),
    routeOnce(api.clients.verify, ({ params, body }, ctx, tx) =>
      clients.verify(tx, ctx, params.id, body),
    ),
    route(api.clients.taxExemptions, ({ params }, ctx) =>
      within(ctx, (tx) => clients.taxExemptions(tx, ctx, params.id)),
    ),
    routeOnce(api.clients.addTaxExemption, ({ params, body }, ctx, tx) =>
      clients.addTaxExemption(tx, ctx, params.id, body),
    ),

    route(api.clients.exposure, ({ params }, ctx) =>
      within(ctx, (tx) => receivables.exposure(tx, ctx, params.id)),
    ),
    route(api.clients.statement, ({ params, query }, ctx) =>
      within(ctx, (tx) => receivables.statement(tx, ctx, params.id, query)),
    ),
    route(api.clients.aging, ({ params }, ctx) =>
      within(ctx, (tx) => receivables.clientAging(tx, ctx, params.id)),
    ),
    route(api.clients.openItems, ({ params }, ctx) =>
      within(ctx, (tx) => receivables.openItems(tx, ctx, params.id)),
    ),
    route(api.receivables.aging, ({ query }, ctx) =>
      within(ctx, (tx) => receivables.aging(tx, ctx, query)),
    ),
  ];
}
