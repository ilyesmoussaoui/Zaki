import { api } from '@zaki/contracts';
import { route, routeOnce, type Route } from '../../platform/kernel/index.js';
import type { ImportDeps } from './ports.js';
import * as charges from './use-cases/charges.js';
import { listRates, settleExchange } from './use-cases/exchange.js';
import * as files from './use-cases/files.js';
import * as invoices from './use-cases/invoices.js';
import { listLandedCosts } from './use-cases/landed-costs.js';
import { carryCost, receive } from './use-cases/reception.js';

export const routes = (deps: ImportDeps): Route[] => [
  route(api.importFiles.list, ({ query }, ctx) => files.listFiles(deps, query, ctx)),
  route(api.importFiles.get, ({ params }, ctx) => files.getFile(deps, params.id, ctx)),
  routeOnce(api.importFiles.create, ({ body }, ctx, tx) => files.createFile(deps, body, ctx, tx)),
  route(api.importFiles.update, ({ params, body }, ctx) =>
    files.updateFile(deps, params.id, body, ctx),
  ),
  route(api.importFiles.cancel, ({ params, body }, ctx) =>
    files.cancelFile(deps, params.id, body, ctx),
  ),
  route(api.importFiles.close, ({ params, body }, ctx) =>
    files.closeFile(deps, params.id, body, ctx),
  ),
  route(api.importFiles.reopen, ({ params, body }, ctx) =>
    files.reopenFile(deps, params.id, body, ctx),
  ),

  routeOnce(api.importFiles.addInvoice, ({ params, body }, ctx, tx) =>
    invoices.addInvoice(deps, params.id, body, ctx, tx),
  ),
  route(api.importFiles.updateInvoice, ({ params, body }, ctx) =>
    invoices.updateInvoice(deps, params, body, ctx),
  ),
  route(api.importFiles.removeInvoice, ({ params, body }, ctx) =>
    invoices.removeInvoice(deps, params, body, ctx),
  ),
  routeOnce(api.importFiles.settleExchange, ({ params, body }, ctx, tx) =>
    settleExchange(deps, params, body, ctx, tx),
  ),

  routeOnce(api.importFiles.addCharges, ({ params, body }, ctx, tx) =>
    charges.addCharges(deps, params.id, body, ctx, tx),
  ),
  route(api.importFiles.updateCharges, ({ params, body }, ctx) =>
    charges.updateCharges(deps, params, body, ctx),
  ),
  route(api.importFiles.removeCharges, ({ params, body }, ctx) =>
    charges.removeCharges(deps, params, body, ctx),
  ),
  routeOnce(api.importFiles.postCharges, ({ params, body }, ctx, tx) =>
    charges.postCharges(deps, params, body, ctx, tx),
  ),
  routeOnce(api.importFiles.cancelCharges, ({ params, body }, ctx, tx) =>
    charges.cancelCharges(deps, params, body, ctx, tx),
  ),

  routeOnce(api.importFiles.receive, ({ params, body }, ctx, tx) =>
    receive(deps, params.id, body, ctx, tx),
  ),
  routeOnce(api.importFiles.carryCost, ({ params, body }, ctx, tx) =>
    carryCost(deps, params.id, body, ctx, tx),
  ),

  route(api.landedCosts.list, ({ query }, ctx) => listLandedCosts(deps, query, ctx)),
  route(api.exchangeRates.list, (_, ctx) => listRates(deps, ctx)),
];
