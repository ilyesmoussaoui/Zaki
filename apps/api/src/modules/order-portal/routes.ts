import { api, portal } from '@zaki/contracts';
import { route, routeOnce, type Route } from '../../platform/kernel/index.js';
import type { OrderPortalDeps } from './ports.js';
import * as account from './use-cases/account.js';
import * as catalogue from './use-cases/catalogue.js';
import { front, logo } from './use-cases/front.js';
import * as orders from './use-cases/orders.js';
import * as people from './use-cases/people.js';
import * as received from './use-cases/received.js';
import * as session from './use-cases/session.js';
import * as settings from './use-cases/settings.js';

const { portalSession, portalCatalog, portalOrders, portalAccount } = portal;

/** What clients call. */
export const clientRoutes = (deps: OrderPortalDeps): Route[] => [
  route(portalSession.front, ({ query }, ctx) => front(deps, query, ctx)),
  route(portalSession.logo, ({ query }, ctx) => logo(deps, query, ctx)),
  route(portalSession.login, ({ body }, ctx) => session.login(deps, body, ctx)),
  route(portalSession.readInvitation, ({ body }, ctx) =>
    session.readInvitation(deps, body.token, ctx),
  ),
  route(portalSession.acceptInvitation, ({ body }, ctx) =>
    session.acceptInvitation(deps, body, ctx),
  ),
  route(portalSession.me, (_, ctx) => session.me(deps, ctx)),
  route(portalSession.setLocale, ({ body }, ctx) => session.setLocale(deps, body.locale, ctx)),
  route(portalSession.changePassword, ({ body }, ctx) => session.changePassword(deps, body, ctx)),
  route(portalSession.logout, (_, ctx) => session.logout(deps, ctx)),

  route(portalCatalog.families, (_, ctx) => catalogue.families(deps, ctx)),
  route(portalCatalog.usual, (_, ctx) => catalogue.usual(deps, ctx)),
  route(portalCatalog.products, ({ query }, ctx) => catalogue.products(deps, query, ctx)),

  route(portalOrders.quote, ({ body }, ctx) => orders.quote(deps, body, ctx)),
  routeOnce(portalOrders.place, ({ body }, ctx, tx) => orders.place(deps, body, ctx, tx)),
  route(portalOrders.list, ({ query }, ctx) => orders.list(deps, query, ctx)),
  route(portalOrders.get, ({ params }, ctx) => orders.get(deps, params.id, ctx)),
  route(portalOrders.cancel, ({ params }, ctx) => orders.cancel(deps, params.id, ctx)),

  route(portalAccount.summary, (_, ctx) => account.summary(deps, ctx)),
  route(portalAccount.invoices, ({ query }, ctx) => account.invoices(deps, query, ctx)),
  route(portalAccount.invoiceFile, ({ params, query }, ctx) =>
    account.invoiceFile(deps, params.id, query.locale, ctx),
  ),
  route(portalAccount.statement, ({ query }, ctx) => account.statement(deps, query, ctx)),
];

/** What the wholesaler calls. */
export const officeRoutes = (deps: OrderPortalDeps): Route[] => [
  route(api.portalPeople.list, ({ query }, ctx) => people.list(deps, query, ctx)),
  route(api.portalPeople.create, ({ body }, ctx) => people.create(deps, body, ctx)),
  route(api.portalPeople.update, ({ params, body }, ctx) =>
    people.update(deps, params.id, body, ctx),
  ),
  route(api.portalPeople.invite, ({ params }, ctx) => people.invite(deps, params.id, ctx)),
  route(api.receivedOrders.count, (_, ctx) => received.count(deps, ctx)),
  route(api.receivedOrders.list, ({ query }, ctx) => received.list(deps, query, ctx)),
  route(api.portalAdmin.settings, (_, ctx) => settings.read(deps, ctx)),
  route(api.portalAdmin.saveSettings, ({ body }, ctx) => settings.save(deps, body, ctx)),
];
