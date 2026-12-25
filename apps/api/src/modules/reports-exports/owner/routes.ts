import { api } from '@zaki/contracts';
import { route, type Route } from '../../../platform/kernel/index.js';
import type { OwnerDeps } from './ports.js';
import { readAlerts } from './use-cases/alerts.js';
import { readBoard } from './use-cases/board.js';
import * as channels from './use-cases/channels.js';
import { listRules, updateRule } from './use-cases/rules.js';

export const ownerRoutes = (deps: OwnerDeps): Route[] => [
  route(api.ownerDashboard.get, (_, ctx) => readBoard(deps, ctx)),
  route(api.ownerAlerts.list, ({ query }, ctx) => readAlerts(deps, query, ctx)),

  route(api.alertRules.list, (_, ctx) => listRules(deps, ctx)),
  route(api.alertRules.update, ({ params, body }, ctx) => updateRule(deps, params.id, body, ctx)),

  route(api.alertChannels.list, (_, ctx) => channels.listChannels(deps, ctx)),
  route(api.alertChannels.addTelegram, ({ body }, ctx) => channels.addTelegram(deps, body, ctx)),
  route(api.alertChannels.addWhatsapp, ({ body }, ctx) => channels.addWhatsapp(deps, body, ctx)),
  route(api.alertChannels.confirm, ({ params, body }, ctx) =>
    channels.confirmWhatsapp(deps, params.id, body.code, ctx),
  ),
  route(api.alertChannels.addWebhook, ({ body }, ctx) => channels.addWebhook(deps, body, ctx)),
  route(api.alertChannels.secret, ({ params }, ctx) => channels.readSecret(deps, params.id, ctx)),
  route(api.alertChannels.test, ({ params }, ctx) => channels.testChannel(deps, params.id, ctx)),
  route(api.alertChannels.remove, ({ params }, ctx) =>
    channels.removeChannel(deps, params.id, ctx),
  ),
];
